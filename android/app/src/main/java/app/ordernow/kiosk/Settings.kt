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
