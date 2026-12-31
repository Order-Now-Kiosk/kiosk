package app.ordernow.kiosk.nfc

import android.nfc.cardemulation.HostApduService
import android.os.Bundle
import app.ordernow.kiosk.Device

/** 휴대폰을 대면 시스템이 부른다. 답은 모두 [KioskTag]가 정한다. */
class TagService : HostApduService() {
    override fun processCommandApdu(apdu: ByteArray, extras: Bundle?): ByteArray = Device.tag.answer(apdu)

    override fun onDeactivated(reason: Int) = Device.tag.left()
}
