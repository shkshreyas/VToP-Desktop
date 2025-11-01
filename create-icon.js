const sharp = require('sharp');
const pngToIco = require('png-to-ico');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);

async function createIcon() {
    try {
        // Ensure build directory exists
        if (!fs.existsSync('build')) {
            fs.mkdirSync('build');
        }

        console.log('Converting logo.jpg to icon.png (256x256)...');

        // Convert logo.jpg to 256x256 PNG for electron-builder
        await sharp('logo.jpg')
            .resize(256, 256, {
                fit: 'contain',
                background: { r: 255, g: 255, b: 255, alpha: 0 }
            })
            .png()
            .toFile('build/icon.png');

        console.log('✓ PNG icon created at build/icon.png');

        // Convert PNG to ICO for Windows installer
        console.log('Converting PNG to ICO format...');
        try {
            const icoBuffer = await pngToIco(['build/icon.png']);
            fs.writeFileSync('build/icon.ico', icoBuffer);
            console.log('✓ ICO icon created at build/icon.ico');
        } catch (icoError) {
            console.warn('⚠ Could not create ICO, using PNG instead');
            // Copy PNG as fallback
            fs.copyFileSync('build/icon.png', 'build/icon.ico');
        }

        console.log('✓ Ready to build the application');

    } catch (error) {
        console.error('Error creating icon:', error);
        process.exit(1);
    }
}

createIcon();
