console.log("Check new wallpaper");

// ====================== localStorage Handling ======================
const STORAGE_KEY_URL = 'bing_wallpaper_url';
const STORAGE_KEY_DATA = 'bing_wallpaper_base64';
const IMAGE_FETCH_TIMEOUT_MS = 15000;

// `useLocalStorageCache` defaults to true when the option is missing,
// so config notes from older versions keep working.
const cacheEnabled = typeof config === 'undefined' || config.useLocalStorageCache !== false;

function clearCachedWallpaper() {
    try {
        localStorage.removeItem(STORAGE_KEY_URL);
        localStorage.removeItem(STORAGE_KEY_DATA);
    } catch (error) {
        console.error("Failed to clear wallpaper cache:", error);
    }
}

var savedUrl = null;
var savedBase64 = null;

if (cacheEnabled) {
    try {
        savedUrl = localStorage.getItem(STORAGE_KEY_URL);
        savedBase64 = localStorage.getItem(STORAGE_KEY_DATA);
    } catch (error) {
        // localStorage may be unavailable (e.g. blocked storage). Don't let
        // that break the wallpaper update.
        console.error("Failed to read wallpaper cache:", error);
    }
} else {
    // Disabling the cache also frees the space used by previous versions.
    clearCachedWallpaper();
}

// Restore background from localStorage immediately on startup if available.
// This is especially important for mobile devices with no network connection
// to prevent a blank background.
if (cacheEnabled && savedBase64) {
    document.documentElement.style.setProperty('--background-image-url', `url("${savedBase64}")`);
}

// sync before do anything, avoid duplicated update
await api.waitUntilSynced();

/* Run the fetch request in the backend to avoid CORS in frontend */
var [fetchSuccess, imageUrl, imageMessage] = await api.runAsyncOnBackendWithManualTransactionHandling(async () => {
    async function fetchBingImage() {
      try {
        // ==================== Timeout Setting ====================
        const TIMEOUT_MS = 2000; // 2 seconds timeout

        // `mkt` param does not work here, Bing return the result based on your IP address
        const response = await fetch(`https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=1`, {
            signal: AbortSignal.timeout(TIMEOUT_MS)
        });

        if (!response.ok) {
          throw new Error(`Network response was not ok: ${response.status}`);
        }
        var data = await response.json();
        return data;
      } catch (error) {
        log.error('Bing image fetch error:', error);
        throw error;
      }
    }

    try {
        var bingDailyNote = await api.searchForNote(`#BingDailyNote`);
        var data = await fetchBingImage();
        var newUrl = `https://www.bing.com${data.images[0].url}`;
        var cssText = await bingDailyNote.getContent();
        var regex = /(--background-image-url:\s*url\(")([^"]+)("\);)/;
        var match = cssText.match(regex);

        if (match) {
            var oldUrl = match[2];
            if (oldUrl != newUrl) {
                cssText = cssText.replace(oldUrl, newUrl);
                bingDailyNote.setContent(cssText);
            }
        }

        return [true, newUrl, data.images[0].title + ' -- ' + data.images[0].copyright];

    } catch (error) {
        log.error('Failed to get Bing wallpaper:', error);
        return [false, null, null]; // Return fetchSuccess = false when fetch fails
    }
}, [])

console.log("Fetch success:", fetchSuccess);
console.log("imageUrl:", imageUrl);
console.log("imageMessage:", imageMessage);

await api.waitUntilSynced();

// Use the remote image when the wallpaper cannot be (or should not be) cached.
function applyRemoteWallpaper() {
    if (fetchSuccess && imageUrl) {
        document.documentElement.style.setProperty('--background-image-url', `url("${imageUrl}")`);
    }
}

// Only update localStorage when successfully fetched and URL has changed.
// The Base64 image data is saved so that mobile devices can still display
// the wallpaper even when there is no network connection (avoiding blank background).
if (cacheEnabled && fetchSuccess && imageUrl) {
    // A missing base64 value means a previous save was incomplete, so the
    // image needs to be downloaded again even if the URL has not changed.
    const needUpdate = !savedUrl || savedUrl !== imageUrl || !savedBase64;

    if (needUpdate) {
        try {
            console.log("Image URL changed or no local data, downloading and saving base64...");

            const base64 = await new Promise((resolve, reject) => {
                fetch(imageUrl, { signal: AbortSignal.timeout(IMAGE_FETCH_TIMEOUT_MS) })
                    .then(res => {
                        if (!res.ok) throw new Error(`Failed to fetch image: ${res.status}`);
                        return res.blob();
                    })
                    .then(blob => {
                        const reader = new FileReader();
                        reader.onloadend = () => resolve(reader.result);
                        reader.onerror = () => reject(new Error('FileReader error'));
                        reader.readAsDataURL(blob);
                    })
                    .catch(err => reject(err));
            });

            // Write the image first. If it throws (e.g. quota exceeded), the URL
            // is not recorded and the next startup will retry.
            localStorage.setItem(STORAGE_KEY_DATA, base64);
            localStorage.setItem(STORAGE_KEY_URL, imageUrl);
            document.documentElement.style.setProperty('--background-image-url', `url("${base64}")`);

            console.log("New wallpaper saved as base64 and applied.");

        } catch (e) {
            // Drop only the URL: keep the last good image for offline use and
            // let the next startup download the new one again.
            try {
                localStorage.removeItem(STORAGE_KEY_URL);
            } catch (ignore) { }

            console.error("Failed to download image or save base64:", e);
            applyRemoteWallpaper();
        }
    } else {
        console.log("Image URL unchanged, using cached wallpaper.");
    }
} else if (!cacheEnabled) {
    console.log("LocalStorage cache is disabled, using remote wallpaper.");
    applyRemoteWallpaper();
} else {
    console.log("Failed to fetch new imageUrl from Bing, using existing localStorage wallpaper.");
}

// Show message (only if message was successfully retrieved)
if (config.showMessage && imageMessage) {
    if (window.glob?.device === "mobile") {
        api.showMessage(imageMessage, 1500);
    } else {
        api.showMessage(imageMessage, 3000);
    }
}

await api.waitUntilSynced();
