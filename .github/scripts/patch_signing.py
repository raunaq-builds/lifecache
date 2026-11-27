p = 'android/app/build.gradle'
s = open(p).read()
sc = """    signingConfigs {
        release {
            storeFile file("release.jks")
            storePassword System.getenv("LC_KS_PASS")
            keyAlias System.getenv("LC_KS_ALIAS")
            keyPassword System.getenv("LC_KEY_PASS")
        }
"""
assert '    signingConfigs {\n' in s
s = s.replace('    signingConfigs {\n', sc, 1)
i = s.index('buildTypes {')
j = s.index('release {', i)
old = 'signingConfig signingConfigs.debug'
k = s.index(old, j)
s = s[:k] + 'signingConfig signingConfigs.release' + s[k + len(old):]
open(p, 'w').write(s)
