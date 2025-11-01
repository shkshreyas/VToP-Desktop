const settings = require('electron-settings');

/**
 * Configuration Manager
 * Handles application configuration with persistent storage
 * Allows easy customization of website URL and other settings
 */

// Default configuration values
const DEFAULT_CONFIG = {
    website: {
        url: 'https://vtopcc.vit.ac.in/vtop/login',
        loadTimeout: 30000 // 30 seconds
    },
    window: {
        width: 1200,
        height: 800,
        minWidth: 800,
        minHeight: 600
    },
    autoLogin: {
        minDelay: 1000,
        maxDelay: 3000
    }
};

/**
 * Initialize configuration with defaults if not already set
 * @returns {Promise<void>}
 */
async function initializeConfig() {
    try {
        // Check if config exists, if not set defaults
        const hasConfig = await settings.has('config');

        if (!hasConfig) {
            console.log('Initializing configuration with defaults...');
            await settings.set('config', DEFAULT_CONFIG);
        }
    } catch (error) {
        console.error('Error initializing config:', error);
        throw error;
    }
}

/**
 * Get the complete configuration object
 * @returns {Promise<Object>} The configuration object
 */
async function getConfig() {
    try {
        await initializeConfig();
        const config = await settings.get('config');
        return config || DEFAULT_CONFIG;
    } catch (error) {
        console.error('Error getting config:', error);
        return DEFAULT_CONFIG;
    }
}

/**
 * Get the website URL from configuration
 * @returns {Promise<string>} The website URL
 */
async function getWebsiteUrl() {
    try {
        const config = await getConfig();
        return config.website.url;
    } catch (error) {
        console.error('Error getting website URL:', error);
        return DEFAULT_CONFIG.website.url;
    }
}

/**
 * Set the website URL in configuration
 * @param {string} url - The new website URL
 * @returns {Promise<void>}
 */
async function setWebsiteUrl(url) {
    try {
        const config = await getConfig();
        config.website.url = url;
        await settings.set('config', config);
        console.log(`Website URL updated to: ${url}`);
    } catch (error) {
        console.error('Error setting website URL:', error);
        throw error;
    }
}

/**
 * Reset configuration to defaults
 * @returns {Promise<void>}
 */
async function resetConfig() {
    try {
        await settings.set('config', DEFAULT_CONFIG);
        console.log('Configuration reset to defaults');
    } catch (error) {
        console.error('Error resetting config:', error);
        throw error;
    }
}

module.exports = {
    initializeConfig,
    getConfig,
    getWebsiteUrl,
    setWebsiteUrl,
    resetConfig,
    DEFAULT_CONFIG
};
