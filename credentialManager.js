const { safeStorage } = require('electron');
const settings = require('electron-settings');

/**
 * Save user credentials securely using OS-level encryption
 * @param {string} username - The username to store
 * @param {string} password - The password to encrypt and store
 * @returns {Promise<void>}
 */
async function saveCredentials(username, password) {
    try {
        // Check if safeStorage is available
        if (!safeStorage.isEncryptionAvailable()) {
            throw new Error('Encryption is not available on this system');
        }

        // Encrypt the password using OS-level encryption (Windows DPAPI)
        const encryptedPassword = safeStorage.encryptString(password);

        // Store credentials in persistent storage
        await settings.set('credentials', {
            username: username,
            password: encryptedPassword.toString('base64') // Convert Buffer to base64 string for storage
        });

        console.log('Credentials saved successfully');
    } catch (error) {
        console.error('Error saving credentials:', error);
        throw error;
    }
}

/**
 * Retrieve and decrypt stored credentials
 * @returns {Promise<{username: string, password: string} | null>}
 */
async function getCredentials() {
    try {
        // Check if credentials exist
        if (!await hasCredentials()) {
            return null;
        }

        // Retrieve stored credentials
        const stored = await settings.get('credentials');

        // Check if safeStorage is available for decryption
        if (!safeStorage.isEncryptionAvailable()) {
            throw new Error('Decryption is not available on this system');
        }

        // Convert base64 string back to Buffer and decrypt
        const encryptedBuffer = Buffer.from(stored.password, 'base64');
        const decryptedPassword = safeStorage.decryptString(encryptedBuffer);

        return {
            username: stored.username,
            password: decryptedPassword
        };
    } catch (error) {
        console.error('Error retrieving credentials:', error);
        return null;
    }
}

/**
 * Check if credentials are stored
 * @returns {Promise<boolean>}
 */
async function hasCredentials() {
    try {
        const stored = await settings.get('credentials');
        return stored && stored.username && stored.password;
    } catch (error) {
        console.error('Error checking credentials:', error);
        return false;
    }
}

/**
 * Clear stored credentials from the system
 * @returns {Promise<void>}
 */
async function clearCredentials() {
    try {
        await settings.unset('credentials');
        console.log('Credentials cleared from storage');
    } catch (error) {
        console.error('Error clearing credentials:', error);
        throw error;
    }
}

module.exports = {
    saveCredentials,
    getCredentials,
    hasCredentials,
    clearCredentials
};
