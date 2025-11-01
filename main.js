const { app, BrowserWindow, session, Menu } = require('electron');
const { getCredentials, hasCredentials, clearCredentials, saveCredentials } = require('./credentialManager');
const { getConfig } = require('./config');

// Load dotenv only in development mode
if (process.env.NODE_ENV !== 'production') {
    try {
        require('dotenv').config();
    } catch (e) {
        // dotenv not available in production, which is fine
    }
}

// Keep a global reference of the window object to prevent garbage collection
let mainWindow;
let splashWindow;
let captchaWindow;

// Store credentials loaded at startup
let storedCredentials = null;

// Configuration will be loaded from config module
let CONFIG = null;

/**
 * Clear all session data including cache, cookies, and storage
 * This ensures a fresh session on each application launch
 * @param {Electron.Session} sessionObj - The Electron session object
 * @returns {Promise<void>}
 */
async function clearAllSessionData(sessionObj) {
    try {
        console.log('Clearing session cache...');

        // Clear the cache
        await sessionObj.clearCache();

        // Clear all storage data (cookies, localStorage, sessionStorage, etc.)
        await sessionObj.clearStorageData({
            storages: ['cookies', 'localstorage', 'sessionstorage', 'cachestorage', 'indexdb', 'serviceworkers']
        });

        console.log('Session data cleared successfully');
    } catch (error) {
        console.error('Error clearing session data:', error);
        // Don't throw - allow app to continue even if cache clearing fails
        return;
    }
}

/**
 * Create splash screen window
 */
function createSplashScreen() {
    splashWindow = new BrowserWindow({
        width: 500,
        height: 400,
        transparent: true,
        frame: false,
        alwaysOnTop: true,
        resizable: false,
        icon: 'icon.ico', // Set the window icon
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true
        }
    });

    splashWindow.loadFile('splash.html');
    splashWindow.center();
}

/**
 * Create the main application window
 */
async function createWindow() {
    // Load configuration
    if (!CONFIG) {
        CONFIG = await getConfig();
    }
    // Create the browser window with security settings (hidden initially)
    mainWindow = new BrowserWindow({
        width: CONFIG.window.width,
        height: CONFIG.window.height,
        minWidth: CONFIG.window.minWidth,
        minHeight: CONFIG.window.minHeight,
        show: false, // Don't show until ready
        icon: 'icon.ico', // Set the window icon
        webPreferences: {
            // Security settings
            nodeIntegration: false,        // Disable Node.js integration in renderer
            contextIsolation: true,         // Enable context isolation for security
            enableRemoteModule: false,      // Disable remote module
            sandbox: true,                  // Enable sandbox mode
            webSecurity: true,              // Enable web security
            allowRunningInsecureContent: false,
            // Set realistic user-agent to minimize captcha challenges
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        }
    });

    // Remove the menu bar (File, Edit, View, Window, Help)
    Menu.setApplicationMenu(null);

    // Set up page load event listener for auto-login
    mainWindow.webContents.on('did-finish-load', async () => {
        console.log('Page finished loading');
        const currentURL = mainWindow.webContents.getURL();
        console.log('Current URL:', currentURL);

        // Check if we're on login page or logged in
        const isLoginPage = currentURL.includes('/login') || currentURL.includes('prelogin/setup');
        const isHomePage = currentURL.includes('/vtop/open/page');

        // Determine if user is logged in (on portal pages like /content, /student, etc.)
        const isLoggedIn = currentURL.includes('vtopcc.vit.ac.in/vtop/') && !isLoginPage && !isHomePage;

        // If credentials are stored and we're on login/home page, keep splash screen
        // Only show main window if: no credentials OR successfully logged in
        if (storedCredentials && storedCredentials.username && (isLoginPage || isHomePage)) {
            console.log('🔒 Credentials stored - keeping splash screen, auto-login in progress...');
            // Keep splash screen visible, don't show main window yet
        } else if (isLoggedIn) {
            // Successfully logged in - close splash and show main window
            console.log('✓ Login successful - showing main window');
            if (splashWindow && !splashWindow.isDestroyed()) {
                splashWindow.close();
                splashWindow = null;
            }
            mainWindow.show();
            mainWindow.focus();
        } else if (!storedCredentials) {
            // No credentials - show login page for manual login
            console.log('ℹ No credentials - showing login page for manual entry');
            if (splashWindow && !splashWindow.isDestroyed()) {
                splashWindow.close();
                splashWindow = null;
            }
            mainWindow.show();
            mainWindow.focus();
        }

        // Set up Sign out button listener to clear credentials
        await setupSignOutListener();

        // Always try to click Student button first (if it exists on the page)
        const studentButtonClicked = await clickStudentButton();

        // If Student button was not found, check if we're on the login page
        if (!studentButtonClicked && isLoginPage) {
            // Set up credential capture for manual login
            await setupCredentialCapture();

            // Retrieve credentials when login page loads
            if (storedCredentials && storedCredentials.username && storedCredentials.password) {
                console.log('On login page, credentials available, preparing to inject...');
                await injectCredentialsWithCaptchaDetection(storedCredentials.username, storedCredentials.password);
            } else {
                console.log('On login page, no credentials available for auto-login - please login manually');
            }
        }
    });

    // Listen for navigation to detect sign out, credential save, and successful login
    mainWindow.webContents.on('will-navigate', async (event, url) => {
        console.log('Navigation detected to:', url);

        if (url.includes('#clear-credentials')) {
            console.log('Clearing stored credentials after sign out...');
            await clearStoredCredentials();
        } else if (url.includes('#save-credentials')) {
            console.log('Detected login attempt, will save credentials after successful login...');
            // Wait a bit for the page to navigate after login
            setTimeout(async () => {
                const currentURL = mainWindow.webContents.getURL();
                // Check if we're no longer on the login page (successful login)
                if (!currentURL.includes('/login') && !currentURL.includes('prelogin/setup')) {
                    await saveCapturedCredentials();

                    // Close splash screen on successful login
                    if (splashWindow && !splashWindow.isDestroyed()) {
                        console.log('✓ Login successful - closing splash screen');
                        splashWindow.close();
                        splashWindow = null;
                    }
                }
            }, 2000);
        } else {
            // Check if navigating away from login page (successful login)
            const isLeavingLogin = !url.includes('/login') && !url.includes('prelogin/setup') && !url.includes('/vtop/open/page');
            if (isLeavingLogin && storedCredentials) {
                console.log('✓ Navigating to portal - login successful');
                // Close splash screen
                setTimeout(() => {
                    if (splashWindow && !splashWindow.isDestroyed()) {
                        splashWindow.close();
                        splashWindow = null;
                    }
                    if (!mainWindow.isVisible()) {
                        mainWindow.show();
                        mainWindow.focus();
                    }
                }, 500);
            }
        }
    });

    // Also listen for hash changes
    mainWindow.webContents.on('did-navigate-in-page', async (event, url) => {
        if (url.includes('#clear-credentials')) {
            console.log('Clearing stored credentials after sign out...');
            await clearStoredCredentials();
        } else if (url.includes('#save-credentials')) {
            console.log('Detected login attempt, will save credentials after successful login...');
            // Wait a bit for the page to navigate after login
            setTimeout(async () => {
                const currentURL = mainWindow.webContents.getURL();
                // Check if we're no longer on the login page (successful login)
                if (!currentURL.includes('/login') && !currentURL.includes('prelogin/setup')) {
                    await saveCapturedCredentials();

                    // Close splash screen on successful login
                    if (splashWindow && !splashWindow.isDestroyed()) {
                        console.log('✓ Login successful - closing splash screen');
                        splashWindow.close();
                        splashWindow = null;
                    }
                }
            }, 2000);
        }
    });

    // Handle page load failures
    mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL) => {
        console.error(`Failed to load page: ${errorDescription} (Error code: ${errorCode})`);

        // Show error page with retry option
        const errorHTML = `
            <!DOCTYPE html>
            <html>
            <head>
                <title>Connection Error</title>
                <style>
                    body {
                        font-family: Arial, sans-serif;
                        display: flex;
                        justify-content: center;
                        align-items: center;
                        height: 100vh;
                        margin: 0;
                        background-color: #f5f5f5;
                    }
                    .error-container {
                        text-align: center;
                        padding: 40px;
                        background: white;
                        border-radius: 8px;
                        box-shadow: 0 2px 10px rgba(0,0,0,0.1);
                        max-width: 500px;
                    }
                    h1 { color: #d32f2f; }
                    p { color: #666; margin: 20px 0; }
                    button {
                        background-color: #1976d2;
                        color: white;
                        border: none;
                        padding: 12px 24px;
                        font-size: 16px;
                        border-radius: 4px;
                        cursor: pointer;
                        margin: 10px;
                    }
                    button:hover { background-color: #1565c0; }
                    .error-details {
                        background: #f5f5f5;
                        padding: 10px;
                        border-radius: 4px;
                        margin: 20px 0;
                        font-family: monospace;
                        font-size: 12px;
                        color: #666;
                    }
                </style>
            </head>
            <body>
                <div class="error-container">
                    <h1>⚠️ Connection Error</h1>
                    <p>Unable to load the college website. Please check your internet connection.</p>
                    <div class="error-details">
                        <strong>URL:</strong> ${validatedURL}<br>
                        <strong>Error:</strong> ${errorDescription}
                    </div>
                    <button onclick="location.reload()">Retry</button>
                    <button onclick="require('electron').remote.app.quit()">Close App</button>
                </div>
            </body>
            </html>
        `;

        mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(errorHTML)}`);
    });

    // Handle certificate errors (for self-signed certificates if needed)
    mainWindow.webContents.on('certificate-error', (event, url, error, certificate, callback) => {
        console.warn(`Certificate error for ${url}: ${error}`);
        // For production, you should validate the certificate properly
        // For now, we'll reject invalid certificates
        callback(false);
    });

    // Set a timeout for page loading
    const loadTimeout = setTimeout(() => {
        if (mainWindow && mainWindow.webContents.isLoading()) {
            console.error('Page load timeout exceeded');
            mainWindow.webContents.stop();
        }
    }, CONFIG.website.loadTimeout);

    // Clear timeout when page loads successfully
    mainWindow.webContents.once('did-finish-load', () => {
        clearTimeout(loadTimeout);
    });

    // Load the college website URL after cache clearing
    console.log(`Loading website: ${CONFIG.website.url}`);
    mainWindow.loadURL(CONFIG.website.url).catch(error => {
        console.error('Error loading URL:', error);
    });

    // Handle window closed event
    mainWindow.on('closed', () => {
        mainWindow = null;
    });
}

/**
 * Initialize test credentials from .env file (for testing only)
 * @returns {Promise<boolean>}
 */
async function initializeTestCredentials() {
    try {
        const testMode = process.env.TEST_MODE === 'true';
        const testUsername = process.env.TEST_USERNAME;
        const testPassword = process.env.TEST_PASSWORD;

        if (testMode && testUsername && testPassword && testUsername !== 'your_username_here') {
            console.log('🧪 TEST MODE: Using credentials from .env file');
            console.log('🧪 Test Username:', testUsername);

            // Save test credentials
            await saveCredentials(testUsername, testPassword);
            console.log('✓ Test credentials saved successfully');

            return true;
        }
        return false;
    } catch (error) {
        console.error('Error initializing test credentials:', error);
        return false;
    }
}

/**
 * Load stored credentials on application startup
 * @returns {Promise<boolean>} Returns true if credentials were loaded successfully
 */
async function loadStoredCredentials() {
    try {
        console.log('Checking for stored credentials...');

        // Check if test mode is enabled
        const testMode = process.env.TEST_MODE === 'true';
        if (testMode) {
            console.log('🧪 TEST MODE ENABLED');
            await initializeTestCredentials();
        }

        if (await hasCredentials()) {
            storedCredentials = await getCredentials();
            if (storedCredentials && storedCredentials.username && storedCredentials.password) {
                console.log('✓ Credentials loaded successfully for user:', storedCredentials.username);
                return true;
            } else {
                console.warn('⚠ Failed to decrypt stored credentials');
                storedCredentials = null;
                return false;
            }
        } else {
            console.log('ℹ No stored credentials found - manual login required');
            storedCredentials = null;
            return false;
        }
    } catch (error) {
        console.error('✗ Error loading credentials on startup:', error.message);
        storedCredentials = null;
        return false;
    }
}

/**
 * Clear stored credentials from the system
 * @returns {Promise<void>}
 */
async function clearStoredCredentials() {
    try {
        console.log('Clearing stored credentials...');
        await clearCredentials();
        storedCredentials = null;
        console.log('✓ Credentials cleared successfully');

        // Show notification to user
        const { dialog } = require('electron');
        dialog.showMessageBox(mainWindow, {
            type: 'info',
            title: 'Signed Out',
            message: 'Your credentials have been removed from this device.',
            buttons: ['OK']
        });
    } catch (error) {
        console.error('✗ Error clearing credentials:', error);
    }
}

/**
 * Set up listener for Sign out button to clear stored credentials
 * @returns {Promise<void>}
 */
async function setupSignOutListener() {
    try {
        const listenerScript = `
            (function() {
                try {
                    // Find the Sign out button
                    const signOutButton = document.querySelector('button.btn.btn-success[type="submit"]');
                    
                    if (signOutButton && signOutButton.textContent.includes('Sign out')) {
                        // Check if listener already added
                        if (!signOutButton.hasAttribute('data-listener-added')) {
                            signOutButton.setAttribute('data-listener-added', 'true');
                            
                            // Add click listener
                            signOutButton.addEventListener('click', function() {
                                console.log('Sign out button clicked - credentials will be cleared');
                                // Send message to main process to clear credentials
                                window.location.hash = '#clear-credentials';
                            });
                            
                            console.log('Sign out listener added');
                            return { success: true, message: 'Sign out listener added' };
                        } else {
                            return { success: true, message: 'Listener already exists' };
                        }
                    } else {
                        return { success: false, message: 'Sign out button not found' };
                    }
                } catch (error) {
                    console.error('Error setting up sign out listener:', error);
                    return { success: false, message: error.message };
                }
            })();
        `;

        const result = await mainWindow.webContents.executeJavaScript(listenerScript);

        if (result.success) {
            console.log('✓ Sign out listener:', result.message);
        }
    } catch (error) {
        console.error('Error setting up sign out listener:', error);
    }
}

/**
 * Set up listener to capture and save credentials when user logs in manually
 * @returns {Promise<void>}
 */
async function setupCredentialCapture() {
    try {
        const captureScript = `
            (function() {
                try {
                    // Find the login form
                    const usernameField = document.getElementById('username');
                    const passwordField = document.getElementById('password');
                    const submitButton = document.getElementById('submitBtn');
                    
                    if (usernameField && passwordField && submitButton) {
                        // Check if listener already added
                        if (!submitButton.hasAttribute('data-capture-listener')) {
                            submitButton.setAttribute('data-capture-listener', 'true');
                            
                            // Add click listener to capture credentials
                            submitButton.addEventListener('click', function() {
                                const username = usernameField.value;
                                const password = passwordField.value;
                                
                                if (username && password) {
                                    console.log('Capturing credentials for auto-login...');
                                    // Store in sessionStorage temporarily
                                    sessionStorage.setItem('pendingUsername', username);
                                    sessionStorage.setItem('pendingPassword', password);
                                    // Set flag to save after successful login
                                    window.location.hash = '#save-credentials';
                                }
                            });
                            
                            console.log('Credential capture listener added');
                            return { success: true, message: 'Capture listener added' };
                        } else {
                            return { success: true, message: 'Listener already exists' };
                        }
                    } else {
                        return { success: false, message: 'Login form not found' };
                    }
                } catch (error) {
                    console.error('Error setting up credential capture:', error);
                    return { success: false, message: error.message };
                }
            })();
        `;

        const result = await mainWindow.webContents.executeJavaScript(captureScript);

        if (result.success) {
            console.log('✓ Credential capture:', result.message);
        }
    } catch (error) {
        console.error('Error setting up credential capture:', error);
    }
}

/**
 * Save captured credentials after successful login
 * @returns {Promise<void>}
 */
async function saveCapturedCredentials() {
    try {
        const getCredentialsScript = `
            (function() {
                const username = sessionStorage.getItem('pendingUsername');
                const password = sessionStorage.getItem('pendingPassword');
                
                if (username && password) {
                    // Clear from sessionStorage
                    sessionStorage.removeItem('pendingUsername');
                    sessionStorage.removeItem('pendingPassword');
                    return { username, password };
                }
                return null;
            })();
        `;

        const credentials = await mainWindow.webContents.executeJavaScript(getCredentialsScript);

        if (credentials && credentials.username && credentials.password) {
            console.log('Saving credentials for user:', credentials.username);
            await saveCredentials(credentials.username, credentials.password);
            console.log('✓ Credentials saved successfully for future auto-login');

            // Update stored credentials in memory
            storedCredentials = credentials;
        }
    } catch (error) {
        console.error('Error saving captured credentials:', error);
    }
}

/**
 * Click the Student button on the home page to navigate to login
 * @returns {Promise<boolean>} Returns true if button was found and clicked, false otherwise
 */
async function clickStudentButton() {
    try {
        // Add a small delay to ensure page is fully loaded
        await new Promise(resolve => setTimeout(resolve, 500));

        console.log('Attempting to click Student button...');

        // Execute JavaScript to click the student button
        const clickScript = `
            (function() {
                try {
                    // Try multiple methods to find and click the student button/form
                    
                    // Method 1: Find the student form by ID
                    const studentForm = document.getElementById('stdForm');
                    if (studentForm) {
                        studentForm.submit();
                        console.log('Student form submitted via ID');
                        return { success: true, message: 'Student form submitted' };
                    }
                    
                    // Method 2: Find button with text "Student"
                    const buttons = Array.from(document.querySelectorAll('button, a, input[type="button"], input[type="submit"]'));
                    const studentButton = buttons.find(btn => 
                        btn.textContent.toLowerCase().includes('student') || 
                        btn.value?.toLowerCase().includes('student') ||
                        btn.getAttribute('onclick')?.includes('student')
                    );
                    
                    if (studentButton) {
                        studentButton.click();
                        console.log('Student button clicked via text search');
                        return { success: true, message: 'Student button clicked' };
                    }
                    
                    // Method 3: Find any form that might be for student login
                    const forms = document.querySelectorAll('form');
                    for (const form of forms) {
                        const formText = form.textContent.toLowerCase();
                        if (formText.includes('student')) {
                            form.submit();
                            console.log('Student form submitted via form search');
                            return { success: true, message: 'Student form found and submitted' };
                        }
                    }
                    
                    console.warn('Student button/form not found on this page');
                    return { success: false, message: 'Student button/form not found' };
                } catch (error) {
                    console.error('Error clicking student button:', error);
                    return { success: false, message: error.message };
                }
            })();
        `;

        const result = await mainWindow.webContents.executeJavaScript(clickScript);

        if (result.success) {
            console.log('✓ Student button clicked successfully:', result.message);
            return true;
        } else {
            console.log('ℹ Student button not found on this page');
            return false;
        }
    } catch (error) {
        console.error('Error during student button click:', error);
        return false;
    }
}

/**
 * Inject credentials with captcha detection (wrapper function)
 * @param {string} username - The username to inject
 * @param {string} password - The password to inject
 * @returns {Promise<void>}
 */
async function injectCredentialsWithCaptchaDetection(username, password) {
    return await injectCredentials(username, password);
}

/**
 * Inject credentials into the login form and auto-submit
 * Implements random delays to simulate human behavior and minimize captcha challenges
 * If CAPTCHA is present, shows a popup for manual entry
 * @param {string} username - The username to inject
 * @param {string} password - The password to inject
 * @returns {Promise<void>}
 */
async function injectCredentials(username, password) {
    try {
        // Add random delay (1-3 seconds) to simulate human behavior
        const delay = Math.floor(Math.random() * (CONFIG.autoLogin.maxDelay - CONFIG.autoLogin.minDelay)) + CONFIG.autoLogin.minDelay;
        console.log(`Waiting ${delay}ms before injecting credentials...`);

        await new Promise(resolve => setTimeout(resolve, delay));

        // Escape special characters in credentials to prevent injection issues
        const escapedUsername = username.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '\\"');
        const escapedPassword = password.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '\\"');

        // Execute JavaScript to inject credentials and check for CAPTCHA
        const injectionScript = `
            (function() {
                try {
                    // Find username and password fields by their specific IDs
                    const usernameField = document.getElementById('username');
                    const passwordField = document.getElementById('password');
                    
                    if (usernameField && passwordField) {
                        // Fill in the credentials
                        usernameField.value = '${escapedUsername}';
                        passwordField.value = '${escapedPassword}';
                        
                        // Trigger input events to ensure the page recognizes the changes
                        usernameField.dispatchEvent(new Event('input', { bubbles: true }));
                        usernameField.dispatchEvent(new Event('change', { bubbles: true }));
                        usernameField.dispatchEvent(new Event('keyup', { bubbles: true }));
                        passwordField.dispatchEvent(new Event('input', { bubbles: true }));
                        passwordField.dispatchEvent(new Event('change', { bubbles: true }));
                        
                        console.log('✓ Credentials filled in username and password fields');
                        
                        // Check if CAPTCHA field exists
                        const captchaField = document.getElementById('captchaStr');
                        const hasCaptcha = captchaField && captchaField.offsetParent !== null;
                        
                        return { 
                            success: true, 
                            hasCaptcha: hasCaptcha,
                            message: hasCaptcha ? 'Credentials injected - CAPTCHA required' : 'Credentials injected - no CAPTCHA'
                        };
                    } else {
                        const missing = [];
                        if (!usernameField) missing.push('username');
                        if (!passwordField) missing.push('password');
                        console.warn('Form fields not found:', missing.join(', '));
                        return { success: false, hasCaptcha: false, message: 'Form fields not found: ' + missing.join(', ') };
                    }
                } catch (error) {
                    console.error('Error injecting credentials:', error);
                    return { success: false, hasCaptcha: false, message: error.message };
                }
            })();
        `;

        const result = await mainWindow.webContents.executeJavaScript(injectionScript);

        if (result.success) {
            console.log('✓ Auto-login:', result.message);

            if (result.hasCaptcha) {
                // CAPTCHA is present - show popup for manual entry
                await showCaptchaPrompt();
            } else {
                // No CAPTCHA - auto-submit the form
                await autoSubmitForm();
            }
        } else {
            console.warn('⚠ Auto-login: Failed to inject credentials -', result.message);
        }
    } catch (error) {
        console.error('✗ Error during credential injection:', error);
    }
}

/**
 * Show a separate captcha window above splash screen
 * @returns {Promise<void>}
 */
async function showCaptchaPrompt() {
    try {
        console.log('📸 CAPTCHA detected - creating captcha window...');

        // Get captcha image from the page
        const captchaData = await mainWindow.webContents.executeJavaScript(`
            (function() {
                // Look for captcha image - check multiple selectors
                const captchaImg = document.querySelector('img.form-control.img-fluid') || 
                                   document.querySelector('img[src*="data:image"]') ||
                                   document.querySelector('img[src*="captcha"]') || 
                                   document.querySelector('img[id*="captcha"]') ||
                                   document.querySelector('img[class*="captcha"]');
                
                if (captchaImg && captchaImg.src) {
                    return {
                        success: true,
                        src: captchaImg.src,
                        width: captchaImg.width || 200,
                        height: captchaImg.height || 60
                    };
                }
                return { success: false };
            })();
        `);

        if (!captchaData.success) {
            console.warn('Could not find captcha image, showing main window instead');
            mainWindow.show();
            mainWindow.focus();
            return;
        }

        // Create captcha window
        captchaWindow = new BrowserWindow({
            width: 450,
            height: 350,
            frame: false,
            transparent: true,
            alwaysOnTop: true,
            resizable: false,
            skipTaskbar: true,
            webPreferences: {
                nodeIntegration: true,
                contextIsolation: false
            }
        });

        // Create captcha HTML
        const captchaHTML = `
<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <title>Enter CAPTCHA</title>
    <style>
        * {
            margin: 0;
            padding: 0;
            box-sizing: border-box;
        }
        
        body {
            width: 100vw;
            height: 100vh;
            display: flex;
            justify-content: center;
            align-items: center;
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, sans-serif;
            background: transparent;
        }
        
        .captcha-container {
            background: white;
            padding: 30px;
            border-radius: 15px;
            box-shadow: 0 10px 40px rgba(0, 0, 0, 0.3);
            text-align: center;
            animation: slideIn 0.3s ease-out;
        }
        
        @keyframes slideIn {
            from {
                transform: translateY(-30px);
                opacity: 0;
            }
            to {
                transform: translateY(0);
                opacity: 1;
            }
        }
        
        h2 {
            color: #1976d2;
            margin-bottom: 10px;
            font-size: 20px;
        }
        
        .subtitle {
            color: #666;
            margin-bottom: 20px;
            font-size: 14px;
        }
        
        .captcha-image {
            margin: 15px 0;
            border: 2px solid #e0e0e0;
            border-radius: 8px;
            max-width: 100%;
        }
        
        .input-group {
            margin: 20px 0;
        }
        
        input {
            width: 100%;
            padding: 12px;
            font-size: 16px;
            border: 2px solid #1976d2;
            border-radius: 8px;
            outline: none;
            text-align: center;
            letter-spacing: 3px;
            font-weight: bold;
        }
        
        input:focus {
            border-color: #1565c0;
            box-shadow: 0 0 10px rgba(25, 118, 210, 0.3);
        }
        
        button {
            width: 100%;
            padding: 12px;
            font-size: 16px;
            font-weight: 600;
            color: white;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            border: none;
            border-radius: 8px;
            cursor: pointer;
            transition: transform 0.2s;
        }
        
        button:hover {
            transform: translateY(-2px);
            box-shadow: 0 5px 15px rgba(102, 126, 234, 0.4);
        }
        
        button:active {
            transform: translateY(0);
        }
        
        .hint {
            margin-top: 10px;
            font-size: 12px;
            color: #999;
        }
    </style>
</head>
<body>
    <div class="captcha-container">
        <h2>🔐 CAPTCHA Required</h2>
        <p class="subtitle">Please enter the characters shown below</p>
        
        <img src="${captchaData.src}" class="captcha-image" alt="CAPTCHA">
        
        <div class="input-group">
            <input 
                type="text" 
                id="captchaInput" 
                placeholder="Enter CAPTCHA"
                autocomplete="off"
                autofocus
            >
        </div>
        
        <button id="submitBtn">Submit</button>
        
        <p class="hint">Press Enter to submit</p>
    </div>
    
    <script>
        const { ipcRenderer } = require('electron');
        const input = document.getElementById('captchaInput');
        const submitBtn = document.getElementById('submitBtn');
        
        // Focus input
        input.focus();
        
        // Submit on Enter key
        input.addEventListener('keyup', (e) => {
            if (e.key === 'Enter' && input.value.trim()) {
                submitCaptcha();
            }
        });
        
        // Submit on button click
        submitBtn.addEventListener('click', submitCaptcha);
        
        function submitCaptcha() {
            const value = input.value.trim();
            if (value) {
                ipcRenderer.send('captcha-submitted', value);
            }
        }
    </script>
</body>
</html>
        `;

        captchaWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(captchaHTML)}`);
        captchaWindow.center();

        // Handle captcha submission
        const { ipcMain } = require('electron');
        ipcMain.once('captcha-submitted', async (event, captchaValue) => {
            console.log('✓ CAPTCHA entered:', captchaValue);

            // Close captcha window
            if (captchaWindow && !captchaWindow.isDestroyed()) {
                captchaWindow.close();
                captchaWindow = null;
            }

            // Fill captcha in the main window and submit
            await mainWindow.webContents.executeJavaScript(`
                (function() {
                    const captchaField = document.getElementById('captchaStr');
                    if (captchaField) {
                        captchaField.value = '${captchaValue}';
                        captchaField.dispatchEvent(new Event('input', { bubbles: true }));
                        captchaField.dispatchEvent(new Event('change', { bubbles: true }));
                    }
                    
                    // Submit the form
                    const submitBtn = document.getElementById('submitBtn');
                    if (submitBtn) {
                        setTimeout(() => submitBtn.click(), 100);
                    }
                })();
            `);

            console.log('✓ Form submitted with CAPTCHA');
        });

    } catch (error) {
        console.error('✗ Error showing CAPTCHA window:', error);
        // Fallback: show main window
        if (!mainWindow.isVisible()) {
            mainWindow.show();
            mainWindow.focus();
        }
    }
}

/**
 * Auto-submit the login form (when no CAPTCHA is present)
 * @returns {Promise<void>}
 */
async function autoSubmitForm() {
    try {
        console.log('Auto-submitting form (no CAPTCHA detected)...');

        const promptScript = `
            (function() {
                // Check if prompt already exists
                if (document.getElementById('captchaPromptOverlay')) {
                    return { success: false, message: 'Prompt already shown' };
                }
                
                // Create overlay
                const overlay = document.createElement('div');
                overlay.id = 'captchaPromptOverlay';
                overlay.style.cssText = \`
                    position: fixed;
                    top: 0;
                    left: 0;
                    width: 100%;
                    height: 100%;
                    background: rgba(0, 0, 0, 0.7);
                    display: flex;
                    justify-content: center;
                    align-items: center;
                    z-index: 10000;
                \`;
                
                // Create prompt box
                const promptBox = document.createElement('div');
                promptBox.style.cssText = \`
                    background: white;
                    padding: 30px;
                    border-radius: 10px;
                    box-shadow: 0 4px 20px rgba(0,0,0,0.3);
                    text-align: center;
                    max-width: 400px;
                    animation: slideIn 0.3s ease-out;
                \`;
                
                promptBox.innerHTML = \`
                    <style>
                        @keyframes slideIn {
                            from { transform: translateY(-50px); opacity: 0; }
                            to { transform: translateY(0); opacity: 1; }
                        }
                        @keyframes pulse {
                            0%, 100% { transform: scale(1); }
                            50% { transform: scale(1.05); }
                        }
                    </style>
                    <h2 style="color: #1976d2; margin-bottom: 15px;">🔐 Auto-Login Active</h2>
                    <p style="color: #666; margin-bottom: 20px; font-size: 16px;">
                        Your credentials have been filled automatically.<br>
                        <strong>Please enter the CAPTCHA below and press Enter or click Submit.</strong>
                    </p>
                    <button id="closeCaptchaPrompt" style="
                        background: #1976d2;
                        color: white;
                        border: none;
                        padding: 12px 30px;
                        font-size: 16px;
                        border-radius: 5px;
                        cursor: pointer;
                        animation: pulse 2s infinite;
                    ">Got it!</button>
                \`;
                
                overlay.appendChild(promptBox);
                document.body.appendChild(overlay);
                
                // Focus on CAPTCHA field and highlight it
                const captchaField = document.getElementById('captchaStr');
                if (captchaField) {
                    captchaField.style.border = '3px solid #1976d2';
                    captchaField.style.boxShadow = '0 0 10px rgba(25, 118, 210, 0.5)';
                    captchaField.placeholder = 'Enter CAPTCHA and press Enter';
                    
                    // Add Enter key listener to auto-submit
                    captchaField.addEventListener('keyup', function(event) {
                        if (event.key === 'Enter' && captchaField.value.length > 0) {
                            const submitBtn = document.getElementById('submitBtn');
                            if (submitBtn) {
                                submitBtn.click();
                            }
                        }
                    });
                }
                
                // Close button handler
                document.getElementById('closeCaptchaPrompt').addEventListener('click', function() {
                    overlay.remove();
                    if (captchaField) {
                        captchaField.focus();
                    }
                });
                
                // Auto-close after 5 seconds and focus CAPTCHA
                setTimeout(() => {
                    if (overlay.parentNode) {
                        overlay.remove();
                        if (captchaField) {
                            captchaField.focus();
                        }
                    }
                }, 5000);
                
                return { success: true, message: 'CAPTCHA prompt shown' };
            })();
        `;

    } catch (error) {
        console.error('✗ Error showing CAPTCHA window:', error);
        // Fallback: show main window
        if (!mainWindow.isVisible()) {
            mainWindow.show();
            mainWindow.focus();
        }
    }
}

/**
 * Auto-submit the login form (when no CAPTCHA is present)
 * @returns {Promise<void>}
 */
async function autoSubmitForm() {
    try {
        console.log('Auto-submitting form (no CAPTCHA detected)...');

        const submitScript = `
            (function() {
                try {
                    const submitButton = document.getElementById('submitBtn');
                    
                    if (submitButton) {
                        setTimeout(() => {
                            submitButton.click();
                            console.log('✓ Form submitted automatically');
                        }, 500);
                        return { success: true, message: 'Form submitted' };
                    } else {
                        return { success: false, message: 'Submit button not found' };
                    }
                } catch (error) {
                    return { success: false, message: error.message };
                }
            })();
        `;

        const result = await mainWindow.webContents.executeJavaScript(submitScript);

        if (result.success) {
            console.log('✓ Auto-submit:', result.message);
        } else {
            console.warn('⚠ Auto-submit failed:', result.message);
        }

    } catch (error) {
        console.error('✗ Error auto-submitting form:', error);
    }
}

/**
 * Initialize the application with proper startup sequence
 * Sequence: Load config → Load credentials → Clear cache → Create window → Load page → Inject credentials
 */
async function initializeApp() {
    try {
        console.log('=== Application Startup Sequence ===');
        console.log('Step 1: Loading configuration...');

        // Step 1: Load configuration
        CONFIG = await getConfig();
        console.log(`Website URL: ${CONFIG.website.url}`);

        console.log('Step 2: Loading stored credentials...');

        // Step 2: Load credentials before creating window
        const hasStoredCreds = await loadStoredCredentials();

        if (hasStoredCreds) {
            console.log('Step 3: Clearing session cache...');
            // Step 3: Clear all session data before loading the website
            await clearAllSessionData(session.defaultSession);
        } else {
            console.log('Step 3: Skipping cache clear (no credentials to auto-login)');
            // Still clear cache for fresh session
            await clearAllSessionData(session.defaultSession);
        }

        console.log('Step 4: Creating splash screen...');
        // Step 4: Create splash screen first
        createSplashScreen();

        console.log('Step 5: Creating application window...');
        // Step 5: Create window (which will load the page and trigger auto-login)
        await createWindow();

        console.log('=== Startup sequence complete ===');

    } catch (error) {
        console.error('Fatal error during application initialization:', error);

        // Show error dialog to user
        const { dialog } = require('electron');
        dialog.showErrorBox(
            'Application Startup Error',
            `Failed to initialize the application:\n\n${error.message}\n\nThe application will now close.`
        );

        // Exit the application
        app.quit();
    }
}

/**
 * Application ready event
 * This event fires when Electron has finished initialization
 */
app.whenReady().then(async () => {
    await initializeApp();

    // On macOS, re-create window when dock icon is clicked and no windows are open
    app.on('activate', async () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            await createWindow();
        }
    });
}).catch(error => {
    console.error('Error in app.whenReady():', error);
    app.quit();
});

/**
 * Quit when all windows are closed
 * Exception: On macOS, applications stay active until user quits explicitly
 */
app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});

/**
 * Handle application activation (macOS)
 */
app.on('activate', async () => {
    if (mainWindow === null) {
        await createWindow();
    }
});
