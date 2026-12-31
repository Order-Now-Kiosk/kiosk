plugins {
    alias(libs.plugins.android.application)
}

/** 저장소 맨 위에서 `npm run build`로 만든 화면(dist)을 assets/www 로 옮긴다 */
abstract class CopyWeb @Inject constructor(private val files: FileSystemOperations) : DefaultTask() {
    @get:InputFiles
    abstract val dist: ConfigurableFileCollection

    @get:OutputDirectory
    abstract val out: DirectoryProperty

    @TaskAction
    fun copy() {
        check(dist.asFileTree.any { it.name == "index.html" }) { "화면이 없습니다. 저장소 맨 위에서 `npm run build`를 먼저 해 주세요." }
        files.sync {
            from(dist)
            into(out.dir("www"))
        }
    }
}

val web = tasks.register<CopyWeb>("web") {
    dist.from(rootProject.file(providers.gradleProperty("dist").getOrElse("../dist")))
}

android {
    namespace = "app.ordernow.kiosk"
    compileSdk {
        version = release(libs.versions.compileSdk.get().toInt()) {
            minorApiLevel = libs.versions.compileSdkMinor.get().toInt()
        }
    }

    defaultConfig {
        applicationId = "app.ordernow.kiosk"
        minSdk = libs.versions.minSdk.get().toInt()
        targetSdk = libs.versions.targetSdk.get().toInt()
        versionCode = 1
        versionName = "1.0.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
    }
}

androidComponents {
    onVariants { it.sources.assets?.addGeneratedSourceDirectory(web, CopyWeb::out) }
}

dependencies {
    implementation(libs.activity)
    implementation(libs.core.ktx)
    implementation(libs.webkit)
    testImplementation(libs.junit)
}
