import com.huawei.hosscrcpy.api.ScreenCapCallback;
import java.nio.ByteBuffer;
import java.io.ByteArrayInputStream;
import java.io.DataInputStream;

// Exercise the real SDK callback interface without deploying anything to a phone.
final class HosCallback {
    public static void main(String[] args) throws Exception {
        StringBuilder events = new StringBuilder();
        HosBridge.Touch touch = new HosBridge.Touch() {
            public void down(int x, int y) { events.append("D").append(x).append(",").append(y); }
            public void move(int x, int y) { events.append("M").append(x).append(",").append(y); }
            public void up(int x, int y) { events.append("U").append(x).append(",").append(y); }
        };
        byte[] wire = {1,1,0,2,1,1,0,2,0,0, 0,1,0,2,0,3,0,6,0,24};
        HosBridge.gestures(new DataInputStream(new ByteArrayInputStream(wire)), touch);
        if (!events.toString().equals("D257,2U257,2D1,2M2,4M3,6U3,6")) throw new AssertionError(events);
        ScreenCapCallback callback = new HosBridge();
        callback.onReady();
        callback.onData(ByteBuffer.wrap(System.in.readAllBytes()));
    }
}
