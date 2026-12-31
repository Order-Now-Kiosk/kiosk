package app.ordernow.kiosk

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale

/** 웹뷰에는 글을 읽어 주는 기능이 없어서 기기의 것을 빌려준다. 인터넷이 필요한 목소리는 쓰지 않는다. */
class Speech(context: Context, private val ready: (Boolean) -> Unit, private val done: (id: Int, whole: Boolean) -> Unit) {
    private var able: Boolean? = null
    private val tts: TextToSpeech = TextToSpeech(context.applicationContext) { status -> Handler(Looper.getMainLooper()).post { start(status) } }

    private fun start(status: Int) {
        val korean = if (status == TextToSpeech.SUCCESS) tts.voices.orEmpty().filter { it.locale.language == Locale.KOREAN.language && !it.isNetworkConnectionRequired && TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features } else emptyList()
        korean.maxByOrNull { it.quality }?.let { tts.voice = it }
        tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String) = Unit
            override fun onDone(id: String) = done(id.toInt(), true)
            override fun onStop(id: String, interrupted: Boolean) = done(id.toInt(), false)
            override fun onError(id: String, code: Int) = done(id.toInt(), false)

            @Deprecated("옛 안드로이드용")
            override fun onError(id: String) = done(id.toInt(), false)
        })
        able = korean.isNotEmpty()
        tell()
    }

    fun tell() {
        able?.let(ready)
    }

    fun say(id: Int, text: String) {
        if (tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, id.toString()) != TextToSpeech.SUCCESS) done(id, false)
    }

    fun hush() {
        tts.stop()
    }

    fun close() = tts.shutdown()
}
