plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
}

val rushVersionCodeProp = (project.findProperty("rushVersionCode") as? String)?.trim()?.toIntOrNull()
    ?: System.getenv("RUSH_VERSION_CODE")?.trim()?.toIntOrNull()
    ?: 2
val rushVersionNameProp = (project.findProperty("rushVersionName") as? String)?.trim()?.takeIf { it.isNotEmpty() }
    ?: System.getenv("RUSH_VERSION_NAME")?.trim()?.takeIf { it.isNotEmpty() }
    ?: "2.0.0-phase2"
val rushUpdateMetadataUrl = ((project.findProperty("rushUpdateMetadataUrl") as? String)?.trim()?.takeIf { it.isNotEmpty() }
    ?: "https://raw.githubusercontent.com/ivaolivarihs-ops/RUSH-Updates/main/update.json")
    .replace("\"", "\\\"")

val releaseKeystorePath = (project.findProperty("RUSH_KEYSTORE_PATH") as? String)?.trim()
    ?: System.getenv("RUSH_KEYSTORE_PATH")?.trim()
val releaseKeystorePassword = (project.findProperty("RUSH_KEYSTORE_PASSWORD") as? String)
    ?: System.getenv("RUSH_KEYSTORE_PASSWORD")
val releaseKeyAlias = (project.findProperty("RUSH_KEY_ALIAS") as? String)?.trim()
    ?: System.getenv("RUSH_KEY_ALIAS")?.trim()
val releaseKeyPassword = (project.findProperty("RUSH_KEY_PASSWORD") as? String)
    ?: System.getenv("RUSH_KEY_PASSWORD")

val resolvedReleaseKeystore = releaseKeystorePath
    ?.takeIf { it.isNotEmpty() }
    ?.let { raw ->
        val appRelative = file(raw)
        if (appRelative.exists()) appRelative else rootProject.file(raw)
    }
    ?.takeIf { it.exists() }

val hasPersistentKeystore =
    resolvedReleaseKeystore != null &&
        !releaseKeystorePassword.isNullOrEmpty() &&
        !releaseKeyAlias.isNullOrEmpty() &&
        !releaseKeyPassword.isNullOrEmpty()

android {
    namespace = "com.rush.flashcards"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.rush.flashcards"
        minSdk = 26
        targetSdk = 35
        versionCode = rushVersionCodeProp
        versionName = rushVersionNameProp

        buildConfigField("String", "UPDATE_METADATA_URL", "\"$rushUpdateMetadataUrl\"")
        buildConfigField("String", "UPDATES_REPO_SLUG", "\"ivaolivarihs-ops/RUSH-Updates\"")

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    signingConfigs {
        getByName("debug") {
            if (hasPersistentKeystore) {
                storeFile = resolvedReleaseKeystore
                storePassword = releaseKeystorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
                enableV1Signing = true
                enableV2Signing = true
            } else {
                storeFile = file("debug.keystore")
                storePassword = "android"
                keyAlias = "androiddebugkey"
                keyPassword = "android"
            }
        }
        if (hasPersistentKeystore) {
            create("release") {
                storeFile = resolvedReleaseKeystore
                storePassword = releaseKeystorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
                enableV1Signing = true
                enableV2Signing = true
            }
        }
    }

    buildTypes {
        getByName("debug") {
            signingConfig = signingConfigs.getByName("debug")
        }
        release {
            // Single universal R8-shrunk release APK (no ABI splits)
            isMinifyEnabled = true
            isShrinkResources = true
            signingConfigs.findByName("release")?.let { signingConfig = it }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    sourceSets {
        getByName("test").assets.srcDirs("$projectDir/schemas")
        getByName("androidTest").assets.srcDirs("$projectDir/schemas")
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

ksp {
    arg("room.schemaLocation", "$projectDir/schemas")
    arg("room.incremental", "true")
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.ui)
    implementation(libs.androidx.ui.graphics)
    implementation(libs.androidx.ui.tooling.preview)
    implementation(libs.androidx.material3)
    implementation(libs.androidx.material.icons.extended)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.androidx.room.runtime)
    implementation(libs.androidx.room.ktx)
    ksp(libs.androidx.room.compiler)
    implementation(libs.androidx.work.runtime.ktx)
    implementation(libs.okhttp)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.mlkit.text.recognition)
    implementation("com.github.luben:zstd-jni:1.5.6-6@aar")

    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.androidx.room.testing)
    testImplementation("com.github.luben:zstd-jni:1.5.6-6")
    androidTestImplementation(libs.androidx.room.testing)
    debugImplementation(libs.androidx.ui.tooling)
}
