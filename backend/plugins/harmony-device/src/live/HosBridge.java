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
            try { System.in.read(); } catch (IOException ignored) {}
            stop.countDown();
        });
        control.setDaemon(true);
        control.start();
        try {
            device.startCaptureScreen(this);
            stop.await();
        } finally {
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
