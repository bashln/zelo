package app.zelo.rotinas;

import android.graphics.Color;
import android.view.Window;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SystemBars")
public class SystemBarsPlugin extends Plugin {

    @PluginMethod
    public void setStyle(PluginCall call) {
        String bgHex = call.getString("backgroundColor", "#f5f2eb");
        boolean lightIcons = Boolean.TRUE.equals(call.getBoolean("lightIcons", false));

        int parsedColor;
        try {
            parsedColor = Color.parseColor(bgHex);
        } catch (IllegalArgumentException ex) {
            call.reject("Invalid backgroundColor: " + bgHex);
            return;
        }

        AppCompatActivity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }

        activity.runOnUiThread(() -> {
            Window window = activity.getWindow();
            if (window == null) {
                call.resolve();
                return;
            }

            window.setStatusBarColor(parsedColor);
            window.setNavigationBarColor(parsedColor);

            WindowInsetsControllerCompat controller =
                new WindowInsetsControllerCompat(window, window.getDecorView());
            boolean darkIcons = !lightIcons;
            controller.setAppearanceLightStatusBars(darkIcons);
            controller.setAppearanceLightNavigationBars(darkIcons);
            call.resolve();
        });
    }
}
