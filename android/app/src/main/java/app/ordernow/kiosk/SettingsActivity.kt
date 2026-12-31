package app.ordernow.kiosk

import android.content.Intent
import android.os.Bundle
import android.provider.Settings.ACTION_HOME_SETTINGS
import android.widget.Button
import android.widget.CompoundButton
import android.widget.EditText
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.webkit.WebViewCompat

/** 매장에 놓기 전에 한 번 보는 설정. 손님 화면이 아니다. */
class SettingsActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.settings)
        val settings = Settings(this)
        val server = findViewById<EditText>(R.id.server).apply { setText(settings.server) }
        val error = findViewById<TextView>(R.id.error)
        findViewById<CompoundButton>(R.id.home).apply {
            isChecked = settings.home
            setOnCheckedChangeListener { _, on ->
                settings.home = on
                if (on) startActivity(Intent(ACTION_HOME_SETTINGS))
            }
        }
        findViewById<TextView>(R.id.about).text = getString(R.string.about, packageManager.getPackageInfo(packageName, 0).versionName, WebViewCompat.getCurrentWebViewPackage(this)?.versionName)
        findViewById<Button>(R.id.done).setOnClickListener {
            val address = server.text.toString().trim()
            if (address.isNotEmpty() && !Regex("https?://[^\\s/]+(/\\S*)?").matches(address)) {
                error.setText(R.string.wrong_address)
                return@setOnClickListener
            }
            settings.server = address
            finish()
        }
    }
}
