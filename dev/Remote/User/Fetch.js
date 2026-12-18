import { mailKey, readMail, saveMail } from 'Storage/Mail';
import { b64EncodeJSONSafe } from 'Common/Utils';

import { SettingsGet } from 'Common/Globals';
import { SUB_QUERY_PREFIX } from 'Common/Links';

import { AppUserStore } from 'Stores/User/App';
import { SettingsUserStore } from 'Stores/User/Settings';

import { AbstractFetchRemote } from 'Remote/AbstractFetch';

class RemoteUserFetch extends AbstractFetchRemote {

	prefetch(message) {
		if (!message || this.prefetching || message.size > 512000) {
			return;
		}
		clearTimeout(this.prefetchTimer);
		this.prefetchTimer = setTimeout(() => {
			this.prefetching = true;
			this.message(() => {
				this.prefetching = false;
			}, message, true);
		}, 450);
	}

	async message(callback, message, background = false) {
		const {folder, uid, hash, messageId, size, dateTimestamp} = message,
			key = mailKey('body', folder, uid, messageId || '', size, dateTimestamp()),
			sequence = background ? 0 : (this.sequence = (this.sequence || 0) + 1),
			valid = () => background || this.sequence === sequence,
			cached = hash && await readMail(key);
		if (!valid()) {
			return;
		}
		if (cached && cached.Result.hash === hash) {
			delete cached.Result.flags;
			callback(0, cached);
			return;
		}
		if (!background) {
			clearTimeout(this.prefetchTimer);
			this.abort('Message');
		}
		const path = 'Message/' + SUB_QUERY_PREFIX + '/' + b64EncodeJSONSafe([
			folder, uid, AppUserStore.threadsAllowed() && SettingsUserStore.useThreads() ? 1 : 0,
			SettingsGet('accountHash')
		]);
		this.request(background ? 'Prefetch' : 'Message', (error, data) => {
			if (!error && data?.Result?.hash && data.Result.size <= 2097152) {
				saveMail(key, data);
			}
			if (valid()) {
				callback(error, data);
			}
		}, {}, null, path);
	}

	/**
	 * @param {?Function} fCallback
	 * @param {Object} oData
	 */
	saveSettings(fCallback, oData) {
		this.request('SettingsUpdate', fCallback, oData);
	}

	/**
	 * @param {string} key
	 * @param {?scalar} value
	 * @param {?Function} fCallback
	 */
	saveSetting(key, value, fCallback) {
		this.saveSettings(fCallback, {
			[key]: value
		});
	}
}

export default new RemoteUserFetch();
