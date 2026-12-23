# Keep readable stack traces for crash diagnostics
-keepattributes SourceFile,LineNumberTable
-keepattributes *Annotation*

# Preserve BuildConfig constants
-keep class com.rush.flashcards.BuildConfig { *; }

# Kotlinx Serialization
-keepattributes Signature, InnerClasses, EnclosingMethod
-keepclassmembers class com.rush.flashcards.** {
    *** Companion;
}
-keep,includedescriptorclasses class com.rush.flashcards.**$$serializer { *; }
-keepclassmembers class com.rush.flashcards.** {
    static ** serializer(...);
}
-keep @kotlinx.serialization.Serializable class com.rush.flashcards.** { *; }

# Room Database, Entities, DAOs, and TypeConverters
-keep class * extends androidx.room.RoomDatabase
-keep @androidx.room.Entity class * { *; }
-keep @androidx.room.Dao class * { *; }
-keepclassmembers class com.rush.flashcards.data.local.** { *; }

# WorkManager Workers (instantiated reflectively by WorkManager)
-keep class * extends androidx.work.ListenableWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
}

# Zstd JNI native bindings
-keep class com.github.luben.zstd.** { *; }
-keepclasseswithmembernames class com.github.luben.zstd.** {
    native <methods>;
}

# OkHttp / Okio optional JDK/Conscrypt/BouncyCastle checks
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn javax.annotation.**
-dontwarn org.codehaus.mojo.animal_sniffer.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**

# Google ML Kit Text Recognition
-keep class com.google.mlkit.** { *; }
-dontwarn com.google.mlkit.**
-dontwarn com.google.android.gms.**
