import com.huawei.hosscrcpy.api.ScreenCapCallback;
import java.nio.ByteBuffer;

// Exercise the real SDK callback interface without deploying anything to a phone.
final class HosCallback {
    public static void main(String[] args) throws Exception {
        ScreenCapCallback callback = new HosBridge();
        callback.onReady();
        callback.onData(ByteBuffer.wrap(System.in.readAllBytes()));
    }
}
