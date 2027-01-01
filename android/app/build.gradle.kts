import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
}

// 버전은 package.json 에만 적는다. 1.2.3 이면 versionCode 는 10203
val version = Regex("\"version\": \"([^\"]+)\"").find(providers.fileContents(rootProject.layout.projectDirectory.file("../package.json")).asText.get())!!.groupValues[1]

// 배포용 키는 저장소 밖에 둔다. 없으면 개발 키로 서명한다
val keys = rootProject.file("keystore.properties").takeIf { it.exists() }?.let { file -> Properties().apply { file.inputStream().use(::load) } }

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
        versionCode = version.split(".").fold(0) { code, n -> code * 100 + n.toInt() }
        versionName = version
    }

    signingConfigs {
        if (keys != null) {
            create("own") {
                storeFile = rootProject.file(keys.getProperty("storeFile"))
                storePassword = keys.getProperty("storePassword")
                keyAlias = keys.getProperty("keyAlias")
                keyPassword = keys.getProperty("keyPassword")
            }
        }
    }

    packaging {
        jniLibs {
            // 묶어서 싣는다. 안 그러면 받을 파일이 세 배로 커진다
            useLegacyPackaging = true
            excludes += "lib/x86/**"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "rules.pro")
            signingConfig = signingConfigs.getByName(if (keys != null) "own" else "debug")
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
    implementation(libs.onnxruntime)
    testImplementation(libs.junit)
}
