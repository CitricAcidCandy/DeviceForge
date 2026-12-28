use super::{
    checked,
    device::Device,
    device_messages::{Decoder, DeviceMessage},
    model::{Control, Open},
    ownership::{Command, Ownership, View},
    pressed_inputs::PressedInputs,
};
use crate::config::Config;
use deviceforge_plugin_runtime::InvocationContext;
use tokio::{
    io::{AsyncReadExt, AsyncWrite, AsyncWriteExt},
    net::{TcpStream, tcp::OwnedWriteHalf},
};

pub(crate) struct OwnedControl<'a> {
    config: &'a Config,
    ownership: Ownership,
    device: Option<Device>,
    socket: Option<TcpStream>,
    video_control: Option<OwnedWriteHalf>,
    decoder: Decoder,
    parameters: Open,
    pressed: PressedInputs,
}

#[cfg(test)]
mod tests;

impl<'a> OwnedControl<'a> {
    pub(crate) async fn new(
        open: &Open,
        client_id: &str,
        master: bool,
        config: &'a Config,
    ) -> Result<Self, String> {
        let ownership = Ownership::new(&open.device_id, client_id).await?;
        ownership.register(open.control, master).await?;
        let mut parameters = open.clone();
        parameters.audio = false;
        parameters.control = true;
        Ok(Self {
            config,
            ownership,
            device: None,
            socket: None,
            video_control: None,
            decoder: Decoder::new(),
            parameters,
            pressed: PressedInputs::new(),
        })
    }

    pub(crate) async fn refresh(&mut self, context: &InvocationContext) -> Result<View, String> {
        let stop = {
            let guard = self.ownership.lock().await?;
            !guard.is_owner() || guard.needs_handoff()
        };
        // 移交状态已经禁止新输入；补发抬起和设备清理不能占用跨会话协调锁。
        if stop && !self.stop().await {
            return Err("设备控制资源清理未确认".into());
        }
        let mut guard = self.ownership.lock().await?;
        // 重新读取期间的主控抢回、目标离开等变化，只在旧资源已释放后完成最新移交。
        if stop && guard.needs_handoff() {
            guard.finish_handoff()?;
            guard.save().await?;
        }
        let activate = guard.is_owner() && self.device.is_none();
        drop(guard);
        if activate {
            self.device = Some(Device::new());
            let device = self.device.as_mut().ok_or("设备控制资源缺失")?;
            if let Err(error) = device
                .prepare_control(self.config, &self.parameters, context)
                .await
            {
                if error == "ADB直播直接进程清理未确认" {
                    device.unresolved = true;
                }
                return Err(error);
            }
            self.socket = Some(device.connect(context).await?);
            self.decoder = Decoder::new();
        }
        Ok(self.ownership.lock().await?.view())
    }

    pub(crate) async fn command(&self, command: Command) -> Result<View, String> {
        let mut guard = self.ownership.lock().await?;
        guard.command(command)?;
        guard.save().await?;
        if guard.needs_recovery() {
            return Err(
                "旧控制进程已失联，设备资源尚未确认释放，请由部署者核对并清理后恢复控制".into(),
            );
        }
        Ok(guard.view())
    }

    pub(crate) fn bind_video(&mut self, writer: OwnedWriteHalf) {
        self.video_control = Some(writer);
    }

    pub(crate) async fn reset_video(&mut self, context: &InvocationContext) -> Result<(), String> {
        let writer = self.video_control.as_mut().ok_or("视频控制连接未就绪")?;
        checked(context, async {
            writer
                .write_all(&Control::ResetVideo {}.encode()?)
                .await
                .map_err(|_| "设备视频重置失败".to_owned())
        })
        .await
    }

    pub(crate) async fn send(
        &mut self,
        bytes: &[u8],
        revision: Option<u64>,
        context: &InvocationContext,
    ) -> Result<(), String> {
        let guard = self.ownership.lock().await?;
        if !guard.is_owner() || revision != Some(guard.view().control_revision) {
            return Ok(());
        }
        let Some(socket) = self.socket.as_mut() else {
            return Ok(());
        };
        let writer: &mut (dyn AsyncWrite + Send + Unpin) = if uses_video_coordinates(bytes) {
            self.video_control
                .as_mut()
                .ok_or("触摸需要当前视频控制连接")?
        } else {
            socket
        };
        checked(context, async {
            tokio::time::timeout(std::time::Duration::from_secs(1), writer.write_all(bytes))
                .await
                .map_err(|_| "设备控制写入超时")?
                .map_err(|_| "设备控制连接已断开".to_owned())
        })
        .await?;
        self.pressed.record(bytes)
    }

    pub(crate) async fn next(&mut self) -> Result<Vec<DeviceMessage>, String> {
        let Some(socket) = self.socket.as_mut() else {
            return std::future::pending().await;
        };
        let mut buffer = [0_u8; 8192];
        let count = socket
            .read(&mut buffer)
            .await
            .map_err(|_| "设备控制应答读取失败")?;
        if count == 0 {
            self.decoder.finish()?;
            return Err("设备控制连接已断开".into());
        }
        self.decoder.push(&buffer[..count])
    }

    pub(crate) async fn clipboard_guard(&self) -> Result<super::ownership::Guard, String> {
        self.ownership.lock().await
    }

    pub(crate) fn clipboard_enabled(&self) -> bool {
        self.parameters.clipboard_autosync
    }

    pub(super) async fn suspend_inputs(&mut self) -> Result<(), String> {
        // 先让断线前在途的输入失效，再在锁外抬起按键和触点。保留控制归属供原连接恢复。
        {
            let mut guard = self.ownership.lock().await?;
            guard.invalidate_inputs()?;
            guard.save().await?;
        }
        if !self.release_inputs().await {
            return Err("断线后设备输入资源清理未确认".into());
        }
        Ok(())
    }

    async fn release_inputs(&mut self) -> bool {
        if self.pressed.is_empty() {
            return true;
        }
        let mut touches = Vec::new();
        let mut keys = Vec::new();
        for message in self.pressed.release() {
            if uses_video_coordinates(&message) {
                touches.extend(message);
            } else {
                keys.extend(message);
            }
        }
        let (touches_released, keys_released) = tokio::join!(
            release_to(self.video_control.as_mut(), &touches),
            release_to(self.socket.as_mut(), &keys),
        );
        let released = touches_released && keys_released;
        if !released && let Some(device) = self.device.as_mut() {
            device.unresolved = true;
        }
        released
    }

    pub(crate) async fn detach_video(&mut self) -> bool {
        let released = self.release_inputs().await;
        self.video_control = None;
        released
    }

    async fn stop(&mut self) -> bool {
        let released = self.release_inputs().await;
        self.socket = None;
        self.decoder = Decoder::new();
        let Some(device) = self.device.as_mut() else {
            return released;
        };
        if !device.cleanup(self.config, &self.parameters).await || !released {
            return false;
        }
        self.device = None;
        true
    }

    pub(crate) async fn close(&mut self) -> bool {
        let clean = self.stop().await;
        self.video_control = None;
        self.ownership.unregister(clean).await.is_ok() && clean
    }
}

fn uses_video_coordinates(bytes: &[u8]) -> bool {
    bytes.first() == Some(&Control::INJECT_TOUCH_EVENT)
}

async fn release_to(writer: Option<&mut (impl AsyncWrite + Unpin)>, bytes: &[u8]) -> bool {
    if bytes.is_empty() {
        return true;
    }
    let Some(writer) = writer else {
        return false;
    };
    tokio::time::timeout(std::time::Duration::from_secs(1), writer.write_all(bytes))
        .await
        .is_ok_and(|result| result.is_ok())
}
