package app.ordernow.kiosk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.ln

private const val END = 3

/** 웹의 test/devices/near.test.ts 와 같은 예시다. 둘의 답이 같아야 한다 */
class DecodeTest {
    /** 앞의 조각마다 다음에 올 조각의 몫. 나머지는 아주 작다 */
    private val next = mapOf(
        listOf<Int>() to mapOf(5 to .6, 6 to .3, 9 to .1),
        listOf(5) to mapOf(7 to .9, END to .1),
        listOf(5, 7) to mapOf(END to 1.0),
        listOf(6) to mapOf(8 to .5, 7 to .5),
        listOf(6, 8) to mapOf(END to .8, 7 to .2),
        listOf(9) to mapOf(9 to 1.0),
    )
    private var runs = 0
    private val said = ArrayList<Int>()
    private val decoder = Decoder { first, ids ->
        runs++
        if (first) said.clear()
        said += ids
        val share = next[said.drop(1).let { if (it.size > 1 && it.all(9::equals)) listOf(9) else it }]!!
        FloatArray(12) { ln(share[it] ?: 1e-9).toFloat() }
    }
    private fun written(hints: Hints? = null) = Written(decoder, listOf(1)).write(hints)

    @Test
    fun `가장 그럴듯한 것을 적고, 힌트에 든 조각은 더 쳐준다`() {
        assertEquals(listOf(5, 7), written().tokens)
        assertEquals(listOf(6, 8), written(Hints(listOf(listOf(6, 8)), 1f)).tokens)
    }

    @Test
    fun `다르게 적었다면 얼마나 그럴듯한지 견준다`() = assertEquals(ln(.3 * .5 * .8) - ln(.6 * .9), written().score(listOf(6, 8), -9.0)!!, 1e-4)

    @Test
    fun `볼 것도 없으면 모델을 더 돌리지 않는다`() {
        val w = written()
        val before = runs
        assertNull(w.score(listOf(6, 8), -.1))
        assertEquals(before, runs)
    }

    @Test
    fun `같은 말만 되풀이하면 한 번만 남기고, 견주지 않는다`() {
        val w = written(Hints(listOf(listOf(9)), 9f))
        assertEquals(listOf(9), w.tokens)
        assertNull(w.score(listOf(6, 8), -99.0))
    }

    @Test
    fun `그만두라면 거기서 그만둔다`() = assertTrue(Written(decoder, listOf(1)).write(null) { true }.tokens.isEmpty())

    @Test
    fun `되풀이되기 시작한 자리`() {
        assertEquals(3, Written.spun(listOf(4, 5) + List(6) { 8 }))
        assertEquals(2, Written.spun(List(6) { listOf(7, 8) }.flatten()))
        assertNull(Written.spun(listOf(4, 5) + List(5) { 8 }))
    }
}
