import com.huawei.hosscrcpy.api.HosRemoteConfig;
import com.huawei.hosscrcpy.api.HosRemoteDevice;
import com.huawei.hosscrcpy.api.ScreenCapCallback;
import java.io.*;
import java.nio.ByteBuffer;
import java.util.concurrent.CountDownLatch;

// stdout is the private length-prefixed Annex B pipe. SDK logs must never enter it.
final class HosBridge implements ScreenCapCallback {
    private final DataOutputStream pipe = new DataOutputStream(new FileOutputStream(FileDescriptor.out));
    private final CountDownLatch stop = new CountDownLatch(1);
    private volatile boolean failed;

    public synchronized void onData(ByteBuffer data) {
        if (stop.getCount() == 0 || !data.hasRemaining()) return;
        try {
            if (data.remaining() > 4194304) throw new IOException();
            byte[] frame = new byte[data.remaining()];
            data.get(frame);
            pipe.writeInt(frame.length);
            pipe.write(frame);
            pipe.flush();
        } catch (IOException e) { onException(e); }
    }
    public void onException(Throwable cause) { failed = true; stop.countDown(); }
    public void onReady() {}

    interface Touch {
        void down(int x, int y);
        void move(int x, int y);
        void up(int x, int y);
    }

    // Rust 校验后以大端 u16 写入起点、终点、时长。只有完整包才会按下，退出前始终抬起。
    static void gestures(DataInputStream input, Touch touch) throws IOException, InterruptedException {
        while (true) {
            int first = input.read();
            if (first == -1) return;
            int x = first * 256 + input.readUnsignedByte(), y = input.readUnsignedShort();
            int endX = input.readUnsignedShort(), endY = input.readUnsignedShort();
            int duration = input.readUnsignedShort();
            touch.down(x, y);
            try {
                if (duration == 0) Thread.sleep(24);
                else {
                    int steps = Math.max(2, duration / 12);
                    for (int i = 1; i <= steps; ++i) {
                        Thread.sleep(i * duration / steps - (i - 1) * duration / steps);
                        touch.move(x + (endX - x) * i / steps, y + (endY - y) * i / steps);
                    }
                }
            } finally { touch.up(endX, endY); }
        }
    }

    private int run(String[] args) throws Exception {
        HosRemoteConfig config = new HosRemoteConfig(args[0]);
        config.setIp("127.0.0.1");
        config.setHdcPath(args[1]);
        config.setScale(1);
        config.setFrameRate(30);
        // SDK 1.0.18-beta 的 getParams 会将整数左移 20 位，不能直接传 bit/s。
        config.setBitRate(3);
        config.setIFrameInterval(2000);
        HosRemoteDevice device = new HosRemoteDevice(config);
        if (!device.isOnline()) return 3;
        Thread control = new Thread(() -> {
            try {
                gestures(new DataInputStream(System.in), new Touch() {
                    public void down(int x, int y) { device.onTouchDown(x, y); }
                    public void move(int x, int y) { device.onTouchMove(x, y); }
                    public void up(int x, int y) { device.onTouchUp(x, y); }
                });
            } catch (Exception e) { failed = true; }
            finally { stop.countDown(); }
        });
        control.setDaemon(true);
        try {
            device.startCaptureScreen(this);
            control.start();
            stop.await();
        } finally {
            control.interrupt();
            control.join(100);
            device.stopCaptureScreen();
        }
        return failed ? 4 : 0;
    }
    public static void main(String[] args) {
        System.setOut(System.err);
        int exit = 5;
        // With no arguments the source launcher has compiled the bridge. Never open a device.
        try {
            if (args.length == 0) {
                Class.forName(HosRemoteDevice.class.getName(), false, HosBridge.class.getClassLoader());
                exit = 0;
            } else exit = new HosBridge().run(args);
        }
        catch (Throwable ignored) { /* The plugin reports a fixed error without SDK logs. */ }
        System.exit(exit);
    }
}
