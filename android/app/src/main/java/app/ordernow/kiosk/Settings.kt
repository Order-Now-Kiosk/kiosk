package app.ordernow.kiosk

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import androidx.core.content.edit

class Settings(private val context: Context) {
    private val saved = context.getSharedPreferences("settings", Context.MODE_PRIVATE)

    /** 비어 있으면 화면을 만들 때 넣은 주소를 쓴다 */
    var server: String
        get() = saved.getString("server", "").orEmpty()
        set(value) = saved.edit { putString("server", value.trim().trimEnd('/')) }

    /** 카메라와 마이크의 허락을 처음 켰을 때 한 번 물었다 */
    var asked: Boolean
        get() = saved.getBoolean("asked", false)
        set(value) = saved.edit { putBoolean("asked", value) }

    /** 켜면 이 앱을 첫 화면(홈)으로 고를 수 있다. 홈으로 고르면 기기가 켜질 때 저절로 뜬다. */
    var home: Boolean
        get() = context.packageManager.getComponentEnabledSetting(alias) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED
        set(value) = context.packageManager.setComponentEnabledSetting(
            alias,
            if (value) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
            PackageManager.DONT_KILL_APP,
        )

    private val alias = ComponentName(context.packageName, "app.ordernow.kiosk.Home")
}

/** 같은 망 안의 주소인가 */
internal fun isNearby(host: String): Boolean {
    if (host.endsWith(".local")) return true
    val n = host.split('.').map { it.toIntOrNull() ?: return false }
    if (n.size != 4) return false
    return n[0] == 10 || (n[0] == 192 && n[1] == 168) || (n[0] == 172 && n[1] in 16..31) || (n[0] == 100 && n[1] in 64..127) || (n[0] == 169 && n[1] == 254)
}
