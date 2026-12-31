package app.ordernow.kiosk

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.nfc.NfcAdapter
import android.nfc.cardemulation.CardEmulation
import android.os.Build
import androidx.activity.ComponentActivity
import app.ordernow.kiosk.nfc.TagService

/** NFC 부품이 있는지, 켜져 있는지 보고 앱이 앞에 있는 동안 태그 노릇을 맡는다. */
class Nfc(private val activity: ComponentActivity) {
    data class State(val part: String, val detail: String?)

    private val adapter: NfcAdapter? = NfcAdapter.getDefaultAdapter(activity)
    private val canBeTag = activity.packageManager.hasSystemFeature(PackageManager.FEATURE_NFC_HOST_CARD_EMULATION)
    private val service = ComponentName(activity, TagService::class.java)
    private val changed = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = look()
    }

    fun start() {
        activity.registerReceiver(changed, IntentFilter(NfcAdapter.ACTION_ADAPTER_STATE_CHANGED))
        look()
    }

    fun stop() = activity.unregisterReceiver(changed)

    private fun look() = Device.setNfc(
        when {
            adapter == null -> State("NONE", "NFC 없음")
            !canBeTag -> State("NONE", "태그가 될 수 없는 NFC")
            !adapter.isEnabled -> State("ERROR", "NFC 꺼짐")
            else -> State("READY", null)
        },
    )

    /** 같은 태그 번호를 쓰는 다른 앱이 있어도 이 앱이 답하게 한다. */
    fun front() {
        if (adapter == null || !canBeTag) return
        CardEmulation.getInstance(adapter).setPreferredService(activity, service)
        // 키오스크가 손님 카드를 태그로 읽어 다른 창을 띄우지 않게, 읽기는 끄고 답하기만 켠다.
        if (Build.VERSION.SDK_INT >= 35) adapter.setDiscoveryTechnology(activity, NfcAdapter.FLAG_READER_DISABLE, NfcAdapter.FLAG_LISTEN_KEEP)
    }

    fun back() {
        if (adapter == null || !canBeTag) return
        if (Build.VERSION.SDK_INT >= 35) adapter.resetDiscoveryTechnology(activity)
        CardEmulation.getInstance(adapter).unsetPreferredService(activity)
    }
}
