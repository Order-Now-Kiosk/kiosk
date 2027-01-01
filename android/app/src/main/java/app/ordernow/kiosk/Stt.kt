package app.ordernow.kiosk

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import ai.onnxruntime.TensorInfo
import android.app.ActivityManager
import android.content.Context
import android.net.ConnectivityManager
import android.os.Build
import android.util.Log
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.nio.FloatBuffer
import java.nio.LongBuffer
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

private class Part(val name: String, val size: Long, val sha256: String)

// 판과 파일을 못 박아 둔다. 저장소가 바뀌어도 확인한 것과 같은 파일만 쓴다. 웹의 src/devices/writer.ts 와 같은 판이다.
private const val FROM = "https://huggingface.co/onnx-community/cohere-transcribe-2.0-nano-ONNX/resolve"
private const val REVISION = "772ddbc4c50b683b944afd58dc48e1bbc9040797"
private const val ENCODER = "encoder_model_q4.onnx"
private const val DECODER = "decoder_model_merged_q4.onnx"
private val PARTS = listOf(
    Part(ENCODER, 963_817, "785079b9d128be0c60875457f9d532d54a3877f9872a508618951c5806341030"),
    Part(DECODER, 231_730, "4cfefda868de8c21a6dc61f1b02866fa9a6a2a6adc665f3fa2ed7d7d4aae2a87"),
    Part("${DECODER}_data", 119_590_912, "f16753ba8f7be5743b85430768d2f956aee6cf88bd16ca858e2234488a385a67"),
    Part("${ENCODER}_data", 423_022_036, "455bd3e0856f847048a851f46bdbd1ae1b4e270ba2b1f0e9268bfc94a5e4cfaa"),
)
private val TOTAL = PARTS.sumOf { it.size }
private const val SPARE = 200_000_000L
private const val LEAST_MEMORY = 2_500_000_000L
private const val AGAIN_SEC = 60L
private const val MEL = 128L
private const val TAG = "Stt"

/**
 * 받아쓰기(Cohere Transcribe 2.0 Nano). 웹 화면이 만든 소리의 모양을 받아 글자 조각의 번호를 돌려준다.
 * 웹뷰 안에서 돌리는 것보다 열 배쯤 빨라서 여기서 돌린다. 모델은 처음 한 번 받고, 소리는 메모리에서만 쓴다.
 */
class Stt(private val context: Context, private val send: (type: String, values: Array<Pair<String, Any?>>) -> Unit) {
    private data class State(val step: String, val percent: Int? = null, val detail: String? = null)

    private class Opened(val encoder: OrtSession, val decoder: OrtSession)

    private val work = Executors.newSingleThreadScheduledExecutor()
    private val env by lazy { OrtEnvironment.getEnvironment() }
    private val dir = File(context.noBackupFilesDir, "stt/$REVISION")
    private var opened: Opened? = null
    private var hints: Hints? = null

    /** 방금 적은 소리. 다시 견줄 때까지 들고 있는다 */
    private var heard: Heard? = null

    /** 가장 최근에 부탁받은 것. 말하는 동안 얼른 적던 것은 새것이 오면 적다 만다 */
    @Volatile
    private var newest = 0

    @Volatile
    private var state = State("ABSENT")
        set(value) {
            if (value == field) return
            field = value
            tell()
        }

    private fun tell() = send("stt.state", arrayOf("step" to state.step, "percent" to state.percent, "detail" to state.detail))

    /** 화면이 떴다. 받아 둔 것이 있거나 돈이 드는 통신(데이터)이 아니면 바로 켠다 */
    fun hello() {
        if (state.step == "ABSENT") {
            if (!able()) state = State("NONE", detail = "메모리가 모자란 기기예요")
            else if (PARTS.all(::have) || !context.getSystemService(ConnectivityManager::class.java).isActiveNetworkMetered) return get()
        }
        tell()
    }

    /** 모델을 받고 켠다 */
    fun get() {
        if (state.step != "ABSENT" && state.step != "ERROR") return tell()
        state = State("LOADING")
        work.execute(::open)
    }

    private fun able(): Boolean {
        val memory = ActivityManager.MemoryInfo().also { context.getSystemService(ActivityManager::class.java).getMemoryInfo(it) }
        return Build.SUPPORTED_64_BIT_ABIS.isNotEmpty() && memory.totalMem >= LEAST_MEMORY
    }

    private fun open() {
        try {
            // 옛 판은 지운다.
            dir.parentFile?.listFiles()?.forEach { if (it != dir) it.deleteRecursively() }
            if (!dir.isDirectory && !dir.mkdirs()) throw IOException("mkdirs")
            for (part in PARTS) fetch(part)
            state = State("LOADING")
            val options = OrtSession.SessionOptions().apply { setIntraOpNumThreads(Runtime.getRuntime().availableProcessors().coerceIn(1, 4)) }
            opened = options.use { Opened(env.createSession(File(dir, ENCODER).path, it), env.createSession(File(dir, DECODER).path, it)) }
            state = State("READY")
        } catch (e: NoRoom) {
            state = State("ERROR", detail = "저장 공간이 모자라요")
        } catch (e: Exception) {
            Log.w(TAG, "받아쓰기 모델", e)
            state = State("ERROR", detail = if (e is IOException) "받아쓰기 모델을 받지 못했어요" else "받아쓰기 모델을 켜지 못했어요")
            // 인터넷이 돌아오면 받던 데부터 이어서 받는다.
            if (e is IOException) work.schedule({ if (state.step == "ERROR") get() }, AGAIN_SEC, TimeUnit.SECONDS)
        }
    }

    private class NoRoom : IOException()

    private fun have(part: Part) = File(dir, part.name).length() == part.size

    /** 다 받아서 맞는지 본 것만 제 이름을 갖는다. 끊겼으면 다음에 이어서 받는다 */
    private fun fetch(part: Part) {
        if (have(part)) return
        val half = File(dir, "${part.name}.part")
        if (half.length() > part.size) half.delete()
        val sum = MessageDigest.getInstance("SHA-256")
        val bytes = ByteArray(1 shl 18)
        if (half.exists()) half.inputStream().use { file -> generateSequence { file.read(bytes).takeIf { it >= 0 } }.forEach { sum.update(bytes, 0, it) } }
        if (half.length() < part.size) {
            if (dir.usableSpace < TOTAL - PARTS.filter(::have).sumOf { it.size } - half.length() + SPARE) throw NoRoom()
            val line = URL("$FROM/$REVISION/onnx/${part.name}").openConnection() as HttpURLConnection
            try {
                line.connectTimeout = 20_000
                line.readTimeout = 30_000
                if (half.length() > 0) line.setRequestProperty("Range", "bytes=${half.length()}-")
                val resumed = line.responseCode == HttpURLConnection.HTTP_PARTIAL
                if (!resumed && line.responseCode != HttpURLConnection.HTTP_OK) throw IOException("HTTP ${line.responseCode}")
                if (!resumed) sum.reset()
                FileOutputStream(half, resumed).use { file ->
                    val before = PARTS.takeWhile { it != part }.sumOf { it.size }
                    var got = if (resumed) half.length() else 0
                    line.inputStream.use { net ->
                        while (true) {
                            val n = net.read(bytes)
                            if (n < 0) break
                            file.write(bytes, 0, n)
                            sum.update(bytes, 0, n)
                            got += n
                            state = State("LOADING", ((before + got) * 100 / TOTAL).toInt().coerceAtMost(99))
                        }
                    }
                }
            } finally {
                line.disconnect()
            }
        }
        if (half.length() < part.size) throw IOException("끊김")
        if (sum.digest().joinToString("") { "%02x".format(it) } != part.sha256) {
            half.delete()
            throw IOException("다른 파일")
        }
        if (!half.renameTo(File(dir, part.name))) throw IOException("rename")
    }

    fun hints(phrases: List<List<Int>>, boost: Float) = work.execute { hints = Hints(phrases, boost) }

    /** 한마디. 못 했으면 번호 대신 null 을 준다. [glance] 는 말하는 동안 얼른 적어 보는 것이다 */
    fun write(id: Int, sound: FloatBuffer, frames: Long, prompt: List<Int>, glance: Boolean) {
        newest = id
        work.execute {
            val tokens = safely {
                heard?.close()
                heard = null
                opened?.let { Heard(it, sound, frames, prompt) }?.also { heard = it }?.written?.write(hints) { glance && newest != id }?.tokens
                    // 적다 만 글은 앞서 보인 것보다 짧다. 보내지 않는다.
                    ?.takeUnless { glance && newest != id }
            }
            send("stt.tokens", arrayOf("id" to id, "tokens" to tokens))
        }
    }

    /** 방금 적은 소리를 이렇게 적었다면 얼마나 그럴듯한지 */
    fun score(id: Int, tries: List<Pair<List<Int>, Double>>) = work.execute {
        val scores = safely { heard?.written?.let { w -> tries.map { (tokens, least) -> w.score(tokens, least) } } }
        send("stt.scores", arrayOf("id" to id, "scores" to scores))
    }

    private fun <T> safely(job: () -> T?): T? = try {
        job()
    } catch (e: Exception) {
        Log.w(TAG, "받아쓰기", e)
        null
    }

    /** 소리 하나와 그것을 적은 글. 앞에서 셈한 것(past)은 조각을 이을 때마다 바뀐다 */
    private inner class Heard(private val models: Opened, sound: FloatBuffer, frames: Long, prompt: List<Int>) : AutoCloseable {
        private val states = OnnxTensor.createTensor(env, sound, longArrayOf(1, frames, MEL)).use { models.encoder.run(mapOf("input_features" to it), setOf("last_hidden_state")) }

        /** 처음에는 길이가 0 이다 */
        private val empty = models.decoder.inputInfo.filterKeys { it.startsWith("past_key_values.") }.mapValues { (_, node) ->
            OnnxTensor.createTensor(env, FloatBuffer.allocate(0), (node.info as TensorInfo).shape.map { if (it < 0) 0 else it }.toLongArray())
        }
        private var start: OrtSession.Result? = null
        private var before: OrtSession.Result? = null
        val written = Written(::run, prompt)

        private fun run(first: Boolean, ids: List<Int>): FloatArray {
            if (first) forget()
            // 소리 쪽 셈(encoder)은 처음 것을 끝까지 쓰고, 글 쪽 셈은 바로 앞의 것을 쓴다.
            val past = empty.mapValues { (name, none) -> ((if (".encoder." in name) start else before)?.get(name.replace("past_key_values", "present"))?.get() ?: none) as OnnxTensor }
            val out = OnnxTensor.createTensor(env, LongBuffer.wrap(LongArray(ids.size) { ids[it].toLong() }), longArrayOf(1, ids.size.toLong())).use {
                models.decoder.run(past + mapOf("input_ids" to it, "encoder_hidden_states" to states[0] as OnnxTensor))
            }
            if (before !== start) before?.close()
            before = out
            if (first) start = out
            val logits = out.get("logits").get() as OnnxTensor
            val (_, length, letters) = logits.info.shape
            return FloatArray(letters.toInt()).also { logits.floatBuffer.apply { position(((length - 1) * letters).toInt()) }.get(it) }
        }

        private fun forget() {
            if (before !== start) before?.close()
            start?.close()
            start = null
            before = null
        }

        override fun close() {
            forget()
            empty.values.forEach(OnnxTensor::close)
            states.close()
        }
    }
}
