// 复用协议 4 和 5 的输入流时，仍保留单协议运行库的 Windows 句柄隔离。
#[cfg(windows)]
fn isolate_stdio() -> std::io::Result<()> {
    use windows_sys::Win32::{
        Foundation::{HANDLE_FLAG_INHERIT, INVALID_HANDLE_VALUE, SetHandleInformation},
        System::Console::{GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE},
    };
    for stream in [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE] {
        // SAFETY: 借用当前进程的标准流句柄，仅清除继承位，不改变所有权。
        let handle = unsafe { GetStdHandle(stream) };
        if !handle.is_null()
            && handle != INVALID_HANDLE_VALUE
            && unsafe { SetHandleInformation(handle, HANDLE_FLAG_INHERIT, 0) } == 0
        {
            return Err(std::io::Error::last_os_error());
        }
    }
    Ok(())
}

#[tokio::main]
async fn main() {
    #[cfg(windows)]
    if isolate_stdio().is_err() {
        std::process::exit(1);
    }
    if let Err(error) =
        deviceforge_harmony_device_plugin::serve(tokio::io::stdin(), tokio::io::stdout()).await
    {
        eprintln!("鸿蒙设备插件协议失败：{error}");
        std::process::exit(1);
    }
}
