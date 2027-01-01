package app.ordernow.kiosk

import org.junit.Assert.assertEquals
import org.junit.Test

/** 웹의 test/devices/hear.test.ts 와 같은 예시다. 둘의 답이 같아야 한다 */
class HintsTest {
    private val hints = Hints(listOf(listOf(1, 2, 3), listOf(1, 4), listOf(2, 5)), 2f)

    @Test
    fun `처음에는 낱말의 첫 조각에 더한다`() = assertEquals(setOf(1, 2), hints.likely(emptyList()))

    @Test
    fun `이어지는 조각과 새로 시작하는 조각에 한 번씩 더한다`() = assertEquals(setOf(1, 2, 4), hints.likely(listOf(9, 1)))

    @Test
    fun `겹친 낱말은 둘 다 잇는다`() = assertEquals(setOf(1, 2, 3, 5), hints.likely(listOf(1, 2)))

    @Test
    fun `나무에서 벗어나면 처음으로 돌아간다`() = assertEquals(setOf(1, 2), hints.likely(listOf(1, 2, 9)))
}
