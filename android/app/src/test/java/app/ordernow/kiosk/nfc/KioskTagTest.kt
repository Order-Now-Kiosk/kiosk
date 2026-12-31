package app.ordernow.kiosk.nfc

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class KioskTagTest {
    private var touched = 0
    private val pushed = mutableListOf<String>()
    private val tag = KioskTag({ touched++ }, { pushed += it })
    private val url = "https://ordernow.example/k/dev_01KDT4QZ8M0000000000000003?c=q3Vd7mXn0aKf2TzPLr8YwA"
    private val code = "ON1/coffee/q3Vd7mXn0aKf2TzPLr8YwA"

    private fun hex(text: String) = text.replace(" ", "").chunked(2).map { it.toInt(16).toByte() }.toByteArray()
    private fun send(text: String) = tag.answer(hex(text)).joinToString("") { "%02X".format(it) }
    private fun push(text: String) = tag.answer(hex("80D00000") + text.toByteArray().size.toByte() + text.toByteArray()).joinToString("") { "%02X".format(it) }

    /** 휴대폰이 하는 차례 그대로 읽는다: 앱 → CC → NDEF 길이 → 나눠 읽기 → 주소 */
    private fun phoneReads(most: Int = 255): String? {
        if (send("00A4040007D276000085010100") != "9000") return null
        assertEquals("9000", send("00A4000C02E103"))
        val cc = tag.answer(hex("00B000000F"))
        assertEquals(17, cc.size)
        assertEquals("000F20", cc.take(3).joinToString("") { "%02X".format(it) })
        val once = minOf(most, (cc[3].toInt() and 0xFF shl 8) or (cc[4].toInt() and 0xFF))
        assertEquals("0406", cc.slice(7..8).joinToString("") { "%02X".format(it) })
        assertEquals("9000", send("00A4000C02" + cc.slice(9..10).joinToString("") { "%02X".format(it) }))
        val length = tag.answer(hex("00B0000002")).let { (it[0].toInt() and 0xFF shl 8) or (it[1].toInt() and 0xFF) }
        var record = byteArrayOf()
        while (record.size < length) {
            val at = 2 + record.size
            val got = tag.answer(byteArrayOf(0, 0xB0.toByte(), (at shr 8).toByte(), at.toByte(), minOf(once, length - record.size).toByte()))
            assertArrayEquals(hex("9000"), got.takeLast(2).toByteArray())
            record += got.dropLast(2)
        }
        assertEquals("D101", record.take(2).joinToString("") { "%02X".format(it) })
        assertEquals(record.size - 4, record[2].toInt() and 0xFF)
        assertEquals('U'.code, record[3].toInt())
        return (if (record[4].toInt() == 4) "https://" else "") + String(record.drop(5).toByteArray())
    }

    @Test
    fun `주소를 그대로 읽는다`() {
        tag.set(url, false)
        assertEquals(url, phoneReads())
        assertEquals(url, phoneReads(most = 16))
        assertEquals(2, touched)
    }

    @Test
    fun `주소가 바뀌면 다음에 댈 때 새 주소가 나온다`() {
        tag.set(url, false)
        phoneReads()
        tag.left()
        tag.set("https://ordernow.example/k/dev_1?c=2", false)
        assertEquals("https://ordernow.example/k/dev_1?c=2", phoneReads())
    }

    @Test
    fun `읽는 도중에 바뀌어도 앞뒤가 섞이지 않는다`() {
        tag.set(url, false)
        send("00A4040007D276000085010100")
        send("00A4000C02E104")
        val first = send("00B0000010")
        tag.set("https://ordernow.example/other", false)
        assertEquals(first, send("00B0000010"))
    }

    @Test
    fun `태그를 비우면 답하지 않는다`() {
        assertNull(phoneReads())
        tag.set(url, false)
        tag.set(null, false)
        assertNull(phoneReads())
        assertEquals("6A82", send("00A4040007D276000085010100"))
        assertEquals(0, touched)
    }

    @Test
    fun `떨어지면 다시 고르기 전에는 읽히지 않는다`() {
        tag.set(url, false)
        send("00A4040007D276000085010100")
        send("00A4000C02E104")
        tag.left()
        assertEquals("6D00", send("00B0000002"))
    }

    @Test
    fun `더미 서버일 때만 글을 받는다`() {
        tag.set(url, false)
        assertEquals("6A82", send("00A4040007F04F524445523100"))
        tag.set(url, true)
        assertEquals("9000", send("00A4040007F04F524445523100"))
        assertEquals("6A80", push("https://example.com/"))
        assertEquals("6A80", push("$code!"))
        assertEquals("9000", push(code))
        assertEquals(listOf(code), pushed)
    }

    @Test
    fun `손님이 주문하는 중이면 글을 받지 않는다`() {
        tag.set(null, true)
        assertEquals("9000", send("00A4040007F04F524445523100"))
        assertEquals("6985", push(code))
        assertEquals(emptyList<String>(), pushed)
    }

    @Test
    fun `잘못된 말에는 오류로 답한다`() {
        tag.set(url, true)
        assertEquals("6700", send("00A4"))
        assertEquals("6700", send("00A4040007D276"))
        assertEquals("6A82", send("00A4040007A0000000041010"))
        assertEquals("9000", send("00A4040007D276000085010100"))
        assertEquals("6985", send("00B0000002"))
        assertEquals("6A82", send("00A4000C02E105"))
        assertEquals("9000", send("00A4000C02E104"))
        assertEquals("6B00", send("00B0040002"))
        assertEquals("6D00", send("00D60000020000"))
    }
}
