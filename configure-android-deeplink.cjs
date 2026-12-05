const fs = require('node:fs');
const path = require('node:path');

const manifestPath = path.join(process.cwd(), 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
if (!fs.existsSync(manifestPath)) {
  console.error(`Android manifest not found: ${manifestPath}`);
  process.exit(1);
}
let xml = fs.readFileSync(manifestPath, 'utf8');
if (xml.includes('android:scheme="galaxy"') && xml.includes('android:host="auth"')) {
  console.log('Galaxy deep link is already configured.');
  process.exit(0);
}
const activityStart = xml.search(/<activity\b[^>]*android:name="[^"]*MainActivity"[^>]*>/);
if (activityStart < 0) {
  console.error('Could not find the Capacitor MainActivity in AndroidManifest.xml');
  process.exit(1);
}
const activityTagEnd = xml.indexOf('>', activityStart) + 1;
const intentFilter = `\n            <intent-filter>\n                <action android:name="android.intent.action.VIEW" />\n                <category android:name="android.intent.category.DEFAULT" />\n                <category android:name="android.intent.category.BROWSABLE" />\n                <data android:scheme="galaxy" android:host="auth" />\n            </intent-filter>`;
xml = xml.slice(0, activityTagEnd) + intentFilter + xml.slice(activityTagEnd);
fs.writeFileSync(manifestPath, xml);
console.log('Configured galaxy://auth deep link.');
