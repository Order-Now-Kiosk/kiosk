package app.ordernow.kiosk.nfc

/**
 * 휴대폰이 읽는 태그 노릇. NFC Forum Type 4 태그에 인터넷 주소 하나를 담는다.
 * 안드로이드에 기대지 않으므로 휴대폰 쪽 코드와 물려 시험할 수 있다.
 */
class KioskTag(private val onTouched: () -> Unit, private val onPushed: (String) -> Unit) {
    private enum class App { NDEF, PUSH }

    private var ndef: ByteArray? = null
    private var push = false
    private var app: App? = null
    private var file: ByteArray? = null

    /** 주소가 null 이면 태그가 없는 것처럼 답한다. [push]는 기기끼리 상태를 나누지 않는 더미 서버일 때만 켠다. */
    @Synchronized
    fun set(url: String?, push: Boolean) {
        ndef = url?.let(::ndefFile)
        this.push = push
    }

    /** 휴대폰이 떨어졌다 */
    @Synchronized
    fun left() {
        app = null
        file = null
    }

    @Synchronized
    fun answer(apdu: ByteArray): ByteArray {
        if (apdu.size < 4) return WRONG_LENGTH
        val head = apdu.take(4).map { it.toInt() and 0xFF }
        return when {
            head == listOf(0x00, 0xA4, 0x04, 0x00) -> selectApp(data(apdu) ?: return WRONG_LENGTH)
            head.take(3) == listOf(0x00, 0xA4, 0x00) && app == App.NDEF -> selectFile(data(apdu) ?: return WRONG_LENGTH)
            head.take(2) == listOf(0x00, 0xB0) && app == App.NDEF -> read(head[2] shl 8 or head[3], apdu)
            head == listOf(0x80, 0xD0, 0x00, 0x00) && app == App.PUSH -> receive(data(apdu) ?: return WRONG_LENGTH)
            else -> UNKNOWN
        }
    }

    private fun selectApp(aid: ByteArray): ByteArray {
        left()
        app = when {
            aid.contentEquals(NDEF_AID) && ndef != null -> App.NDEF
            aid.contentEquals(PUSH_AID) && push -> App.PUSH
            else -> return NOT_FOUND
        }
        if (app == App.NDEF) onTouched()
        return OK
    }

    private fun selectFile(id: ByteArray): ByteArray {
        // 주소가 읽는 도중에 바뀌어도 앞뒤가 섞이지 않게, 고른 순간의 것을 들고 있는다.
        file = when {
            id.contentEquals(CC_ID) -> CC
            id.contentEquals(NDEF_ID) -> ndef
            else -> null
        }
        return if (file == null) NOT_FOUND else OK
    }

    private fun read(offset: Int, apdu: ByteArray): ByteArray {
        val bytes = file ?: return NOT_ALLOWED
        if (offset >= bytes.size) return WRONG_OFFSET
        val asked = apdu.getOrNull(4)?.let { it.toInt() and 0xFF }?.takeIf { it > 0 } ?: 256
        return bytes.copyOfRange(offset, minOf(offset + asked, bytes.size, offset + MAX_READ)) + OK
    }

    private fun receive(data: ByteArray): ByteArray {
        val text = data.toString(Charsets.UTF_8)
        if (!CODE.matches(text)) return WRONG_DATA
        if (ndef == null) return NOT_ALLOWED
        onPushed(text)
        return OK
    }

    private fun data(apdu: ByteArray): ByteArray? {
        val length = apdu.getOrNull(4)?.let { it.toInt() and 0xFF } ?: return null
        return if (apdu.size < 5 + length) null else apdu.copyOfRange(5, 5 + length)
    }

    companion object {
        val NDEF_AID = hex("D2760000850101")
        val PUSH_AID = hex("F04F5244455231")
        private const val MAX_READ = 0xFB
        private val CODE = Regex("ON1/[^/]+/[A-Za-z0-9_-]{22}")
        private val CC_ID = hex("E103")
        private val NDEF_ID = hex("E104")

        // 길이 15, 규격 2.0, 한 번에 251바이트까지 읽기, NDEF 파일 E104, 가장 큰 크기 1024, 읽기만
        private val CC = hex("000F2000FB00FB0406E104040000FF")

        val OK = hex("9000")
        val NOT_FOUND = hex("6A82")
        val NOT_ALLOWED = hex("6985")
        val WRONG_DATA = hex("6A80")
        val WRONG_LENGTH = hex("6700")
        val WRONG_OFFSET = hex("6B00")
        val UNKNOWN = hex("6D00")

        private fun hex(text: String) = text.chunked(2).map { it.toInt(16).toByte() }.toByteArray()

        /** 길이 두 바이트와 NDEF 주소 레코드 하나 */
        private fun ndefFile(url: String): ByteArray {
            val https = "https://"
            val short = url.startsWith(https)
            val body = byteArrayOf(if (short) 4 else 0) + url.removePrefix(if (short) https else "").toByteArray()
            require(body.size <= 255) { "주소가 너무 길다" }
            val record = byteArrayOf(0xD1.toByte(), 1, body.size.toByte(), 'U'.code.toByte()) + body
            return byteArrayOf((record.size shr 8).toByte(), record.size.toByte()) + record
        }
    }
}
