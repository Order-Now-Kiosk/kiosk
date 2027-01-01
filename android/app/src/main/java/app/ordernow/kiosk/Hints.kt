package app.ordernow.kiosk

/**
 * 받아 적을 때 메뉴 이름과 자주 쓰는 말에 점수를 조금 더 준다. 웹의 `src/devices/hints.ts`와 같은 계산이다.
 * 낱말을 글자 조각으로 나눠 나무 모양으로 잇고, 나무에서 이어지는 조각에만 더한다.
 */
class Hints(phrases: List<List<Int>>, val boost: Float) {
    private class Branch : HashMap<Int, Branch>()

    private val root = Branch().apply { for (phrase in phrases) phrase.fold(this) { at, id -> at.getOrPut(id) { Branch() } } }

    /** 여기까지 적었을 때 점수를 더할 조각들. 같은 조각은 한 번만 들어 있다 */
    fun likely(written: List<Int>): Set<Int> {
        var open = emptyList<Branch>()
        for (id in written) open = (open + root).mapNotNull { it[id] }
        return (open + root).flatMapTo(HashSet()) { it.keys }
    }
}
