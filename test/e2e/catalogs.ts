import burger from '../../contracts/seed/burger.json'
import coffee from '../../contracts/seed/coffee.json'
import korean from '../../contracts/seed/korean.json'
import type {Catalog} from '../../src/api/schema'

export default {coffee, burger, korean} as unknown as Record<'coffee' | 'burger' | 'korean', Catalog>
