package app.ordernow.kiosk

import android.annotation.SuppressLint
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import app.ordernow.kiosk.nfc.KioskTag
import org.json.JSONObject

/**
 * 화면(웹)과 이 기기를 잇는 창구. 화면에서는 `window.OrderNowDevice`로 보인다.
 * 주고받는 모양은 저장소의 `src/bridge/native.ts`에 있다.
 */
object Device : WebViewCompat.WebMessageListener {
    private val main = Handler(Looper.getMainLooper())
    private var page: JavaScriptReplyProxy? = null
    private var nfc: Nfc.State = Nfc.State("NONE", null)
    private var speech: Speech? = null

    val tag = KioskTag(
        onTouched = { send("nfc.touched") },
        onPushed = { send("nfc.pushed", "text" to it) },
    )

    override fun onPostMessage(view: WebView, message: WebMessageCompat, origin: Uri, isMainFrame: Boolean, reply: JavaScriptReplyProxy) {
        if (!isMainFrame) return
        page = reply
        val body = JSONObject(message.data ?: return)
        when (body.getString("type")) {
            // 화면이 새로 떴다. 앞 화면이 걸어 둔 주소를 비우고 지금 상태를 알린다.
            "nfc.hello" -> {
                tag.set(null, false)
                tellNfc()
            }
            "nfc.set" -> tag.set(if (body.isNull("url")) null else body.getString("url"), body.getBoolean("push"))
            "speech.hello" -> speech?.tell() ?: run {
                speech = Speech(
                    view.context,
                    ready = { send("speech.state", "ready" to it) },
                    done = { id, whole -> send("speech.done", "id" to id, "whole" to whole) },
                )
            }
            "speech.say" -> speech?.say(body.getInt("id"), body.getString("text"))
            "speech.hush" -> speech?.hush()
        }
    }

    fun setNfc(state: Nfc.State) {
        if (state == nfc) return
        nfc = state
        tellNfc()
    }

    /** 화면이 죽었거나 닫혔다 */
    fun gone() {
        page = null
        tag.set(null, false)
        speech?.close()
        speech = null
    }

    private fun tellNfc() = send("nfc.state", "nfc" to nfc.part, "detail" to nfc.detail)

    // page 는 이 기능이 있는 웹뷰에서만 생긴다.
    @SuppressLint("RequiresFeature")
    private fun send(type: String, vararg values: Pair<String, Any?>) {
        val body = JSONObject().put("type", type)
        for ((key, value) in values) body.put(key, value ?: JSONObject.NULL)
        main.post { page?.postMessage(body.toString()) }
    }
}
