import { SettingsGet } from 'Common/Globals';

const name = 'snappymail-mail:' + location.pathname,
	generation = () => {
		try {
			return localStorage.getItem(name);
		} catch {
			return false;
		}
	},
	session = generation();

let database, loggedOut = false;

const access = async (key, value, clear = false) => {
	try {
		database ||= new Promise((resolve, reject) => {
			const request = indexedDB.open(name, 1);
			request.onupgradeneeded = () => request.result.createObjectStore('mail')
				.createIndex('bodies', ['account', 'saved']);
			request.onsuccess = () => resolve(request.result);
			request.onerror = reject;
		});
		const db = await database;
		return await new Promise((resolve, reject) => {
			const tx = db.transaction('mail', clear || value ? 'readwrite' : 'readonly'),
				store = tx.objectStore('mail');
			tx.onabort = reject;
			if (clear) {
				store.clear();
				tx.oncomplete = resolve;
			} else if (!loggedOut && false !== session && session === generation()) {
				if (value) {
					if ('body' === key[2]) {
						const account = key[1],
							range = IDBKeyRange.bound([account, 0], [account, Infinity]);
						store.put({value, account, saved: Date.now()}, key);
						const cursor = store.index('bodies').openKeyCursor(range, 'prev');
						let count = 0;
						cursor.onsuccess = () => {
							const entry = cursor.result;
							if (entry) {
								if (++count > 32) {
									store.delete(entry.primaryKey);
								}
								entry.continue();
							}
						};
					} else {
						store.put({value}, key);
					}
					tx.oncomplete = resolve;
				} else {
					const request = store.get(key);
					tx.oncomplete = () => resolve(request.result?.value);
				}
			} else {
				resolve();
			}
		});
	} catch {
		// Storage can be unavailable or full. Network reads still work.
	}
};

export const mailKey = (...parts) => [SettingsGet('Email'), SettingsGet('accountHash'), ...parts],
	readMail = key => access(key),
	saveMail = (key, data) => access(key, data),
	clearMail = () => {
		loggedOut = true;
		try {
			localStorage.setItem(name, Date.now());
		} catch {
			// Clear IndexedDB even if local storage is disabled.
		}
		return access(null, null, true);
	};
