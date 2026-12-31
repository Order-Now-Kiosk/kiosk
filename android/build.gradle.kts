// AGP 9 는 Kotlin 을 스스로 켠다. 쓸 Kotlin 버전만 여기서 정한다
buildscript {
    dependencies {
        classpath(libs.kotlin.gradle)
    }
}

plugins {
    alias(libs.plugins.android.application) apply false
}
