package app.ordernow.kiosk

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SettingsTest {
    @Test
    fun `같은 망 안의 주소를 알아본다`() {
        for (host in listOf("10.0.2.2", "192.168.0.18", "172.16.0.1", "100.64.0.2", "169.254.1.1", "shop.local")) assertTrue(host, isNearby(host))
        for (host in listOf("", "127.0.0.1", "localhost", "172.32.0.1", "8.8.8.8", "order-now-kiosk.github.io", "10.example.com")) assertFalse(host, isNearby(host))
    }
}
