const fs = require('node:fs');
const path = require('node:path');
const packageJson = require(path.join(process.cwd(), 'package.json'));
const gradlePath = path.join(process.cwd(), 'android', 'app', 'build.gradle');
if (!fs.existsSync(gradlePath)) {
  console.error(`Android Gradle file not found: ${gradlePath}`);
  process.exit(1);
}
const parts = String(packageJson.version || '1.1.0').split('.').map(value => Number.parseInt(value, 10) || 0);
const [major = 1, minor = 1, patch = 0] = parts;
const versionCode = major * 10000 + minor * 100 + patch;
let gradle = fs.readFileSync(gradlePath, 'utf8');
if (!/defaultConfig\s*\{/.test(gradle)) {
  console.error('Could not find defaultConfig in android/app/build.gradle');
  process.exit(1);
}
if (/versionCode\s+\d+/.test(gradle)) gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
else gradle = gradle.replace(/(defaultConfig\s*\{)/, `$1\n        versionCode ${versionCode}`);
if (/versionName\s+['"][^'"]*['"]/.test(gradle)) gradle = gradle.replace(/versionName\s+['"][^'"]*['"]/, `versionName "${packageJson.version}"`);
else gradle = gradle.replace(/(defaultConfig\s*\{[^\n]*\n)/, `$1        versionName "${packageJson.version}"\n`);
fs.writeFileSync(gradlePath, gradle);
console.log(`Configured Android version ${packageJson.version} (code ${versionCode}).`);
