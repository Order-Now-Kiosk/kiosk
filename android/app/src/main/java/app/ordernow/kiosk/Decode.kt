package app.ordernow.kiosk

import kotlin.math.exp
import kotlin.math.ln

/** 모델을 한 번 돌린다. 앞에서 셈해 둔 것을 이어 쓰고(처음이면 [first]), 마지막 조각 다음에 올 것의 점수를 준다 */
fun interface Decoder {
    fun run(first: Boolean, ids: List<Int>): FloatArray
}

/**
 * 글자 조각을 하나씩 받아 적고, 소리가 비슷한 다른 말이었을지를 같은 소리로 다시 견준다.
 * 웹의 `src/devices/decode.ts`와 같은 계산이다.
 */
class Written(private val decoder: Decoder, private val prompt: List<Int>) {
    val tokens = ArrayList<Int>()

    /** 글 전체의 로그 확률. 끝까지 적지 못했으면 null */
    private var total: Double? = null

    /** n 번째 조각까지의 로그 확률 */
    private val sums = arrayListOf(0.0)

    /** n 번째 조각을 고를 때의 점수. 힌트를 더하기 전의 것 */
    private val steps = ArrayList<FloatArray>()

    /** 가장 그럴듯한 조각을 차례로 적는다. 힌트에 든 조각에는 점수를 더한다. [halt] 가 참이면 거기서 그만둔다 */
    fun write(hints: Hints?, halt: () -> Boolean = { false }): Written {
        var ids = prompt
        while (tokens.size < MOST && !halt()) {
            val scores = decoder.run(steps.isEmpty(), ids)
            val raised = scores.copyOf()
            hints?.let { h -> h.likely(tokens).forEach { raised[it] += h.boost } }
            val best = raised.indices.maxBy { raised[it] }
            val sum = sums.last() + odds(scores, best)
            steps += scores
            if (best == END) {
                total = sum
                break
            }
            tokens += best
            sums += sum
            ids = listOf(best)
            val from = spun(tokens) ?: continue
            tokens.subList(from, tokens.size).clear()
            break
        }
        return this
    }

    /** 다르게 적었다면 얼마나 그럴듯한지, 적은 글과의 차이. 로그 확률은 줄기만 하므로 [least] 아래로 내려가면 그만 본다 */
    fun score(other: List<Int>, least: Double): Double? {
        val total = total ?: return null
        val ids = other + END
        var at = 0
        while (at < other.size && ids[at] == tokens.getOrNull(at)) at++
        var sum = sums[at] - total + odds(steps[at], ids[at])
        var first = true
        while (sum > least && ++at < ids.size) {
            sum += odds(decoder.run(first, if (first) prompt + ids.take(at) else listOf(ids[at - 1])), ids[at])
            first = false
        }
        return sum.takeIf { it > least }
    }

    companion object {
        private const val END = 3
        private const val MOST = 160

        /** 같은 말이 이만큼 되풀이되면 모델이 헛도는 것이다 */
        private const val SPIN = 6

        /** 되풀이되기 시작한 자리. “댕 댕 댕 댕 댕 댕”은 한 번만 남긴다. 헛돌지 않았으면 null */
        fun spun(ids: List<Int>): Int? {
            for (n in 1..4) {
                val from = ids.size - n * SPIN
                if (from >= 0 && (from + n until ids.size).all { ids[it] == ids[it - n] }) return from + n
            }
            return null
        }

        /** 그 조각이 나올 로그 확률 */
        private fun odds(scores: FloatArray, id: Int): Double {
            val most = scores.max().toDouble()
            return scores[id] - most - ln(scores.sumOf { exp(it - most) })
        }
    }
}
