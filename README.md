# VToPCC Desktop App

A desktop application for VIT College portal.

## ⚠️ Disclaimer

**This is NOT an official VIT application.** This app was created by a student purely out of curiosity and for personal use. It has no official affiliation with Vellore Institute of Technology (VIT) or any of its campuses.

Use at your own risk. The developer is not responsible for any issues that may arise from using this application.

## Features

- Auto-login with saved credentials
- Secure credential storage (Windows DPAPI encryption)
- CAPTCHA handling
- Clean, minimal interface

## Installation

### Download
Download `VToPCC-Setup-1.0.0.exe` from the releases section.

### Install
1. Run the installer
2. Follow the installation wizard
3. Launch VToPCC from desktop or Start Menu

## Usage

### First Time
1. Launch the app
2. Enter your VIT credentials on the login page
3. Complete CAPTCHA if prompted
4. Credentials are saved automatically

### Subsequent Launches
- App auto-logs you in
- If CAPTCHA appears, enter it in the popup window
- Direct access to portal

### Sign Out
Click "Sign out" in the portal to clear saved credentials.

## Development

### Prerequisites
- Node.js (v16 or higher)
- npm

### Setup
```bash
npm install
```

### Run
```bash
npm start
```

### Build
```bash
npm run build:win
```

Output: `dist/VToPCC-Setup-1.0.0.exe`

## Security

- Credentials encrypted using Windows DPAPI
- Stored locally on your computer only
- No data sent to external servers
- Credentials cleared on sign out

## License

MIT License - See LICENSE.txt

## Support

This is a personal project with no official support. Use at your own discretion.

---

**Remember:** This is an unofficial student project and is not endorsed by VIT.
