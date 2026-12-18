import 'External/User/ko';

import { SMAudio } from 'Common/Audio';
import { arrayLength } from 'Common/Utils';
import { mailToHelper, setLayoutResizer, dropdownsDetectVisibility, loadAccountsAndIdentities } from 'Common/UtilsUser';

import {
	FolderType,
	ComposeType,
	ClientSideKeyNameFolderListSize
} from 'Common/EnumsUser';

import {
	doc,
	elementById,
	$htmlCL,
	Settings,
	SettingsGet,
	leftPanelDisabled,
	addEventsListener,
	addShortcut
} from 'Common/Globals';

import { UNUSED_OPTION_VALUE } from 'Common/Consts';

import {
	getFolderInboxName,
	getFolderFromCacheList
} from 'Common/Cache';

import { i18n, reloadTime, getErrorMessage } from 'Common/Translator';

import { SettingsUserStore } from 'Stores/User/Settings';
import { NotificationUserStore } from 'Stores/User/Notification';
import { AccountUserStore } from 'Stores/User/Account';
import { ContactUserStore } from 'Stores/User/Contact';
import { FolderUserStore } from 'Stores/User/Folder';
import { PgpUserStore } from 'Stores/User/Pgp';
import { SMimeUserStore } from 'Stores/User/SMime';
import { MessagelistUserStore } from 'Stores/User/Messagelist';
import { ThemeStore, initThemes } from 'Stores/Theme';
import { LanguageStore } from 'Stores/Language';
import { MessageUserStore } from 'Stores/User/Message';
import { initSnooze } from 'Stores/User/Snooze';

import Remote from 'Remote/User/Fetch';

import { LoginUserScreen } from 'Screen/User/Login';
import { MailBoxUserScreen } from 'Screen/User/MailBox';
import { SettingsUserScreen } from 'Screen/User/Settings';

import { startScreens, showScreenPopup, arePopupsVisible } from 'Knoin/Knoin';

import { AbstractApp } from 'App/Abstract';

import { ComposePopupView } from 'View/Popup/Compose';
import { FolderSystemPopupView } from 'View/Popup/FolderSystem';
import { AskPopupView } from 'View/Popup/Ask';

import {
	folderInformation,
	folderInformationMultiply,
	setRefreshFoldersInterval
} from 'Common/Folders';
import { loadFolders } from 'Model/FolderCollection';
import { setupSmartArchiveFolders } from 'Classifier/SmartArchiveSetup';

export class AppUser extends AbstractApp {
	constructor() {
		super(Remote);

		// wakeUp
		const interval = 3600000; // 60m
		let lastTime = Date.now();
		setInterval(() => {
			const currentTime = Date.now();
			(currentTime > (lastTime + interval + 1000))
			&& Remote.request('Version',
					iError => (100 < iError) && location.reload(),
					{ version: Settings.app('version') }
				);
			lastTime = currentTime;
		}, interval);

		addEventsListener(doc, ['keydown','keyup'], (ev=>$htmlCL.toggle('rl-ctrl-key-pressed', ev.ctrlKey)).debounce(500));

		addShortcut('escape,enter', '', dropdownsDetectVisibility);
		addEventListener('click', dropdownsDetectVisibility);

		this.folderList = FolderUserStore.folderList;
		this.messageList = MessagelistUserStore;

		this.ask = AskPopupView;

		this.loadAccountsAndIdentities = loadAccountsAndIdentities;
	}

	/**
	 * @param {number} iFolderType
	 * @param {string} sFromFolderFullName
	 * @param {Set} oUids
	 * @param {boolean=} bDelete = false
	 * @param {Array=} messages
	 */
	async moveMessagesToFolderType(iFolderType, sFromFolderFullName, oUids, bDelete, messages = MessagelistUserStore()) {
		let oMoveFolder = null,
			nSetSystemFoldersNotification = 0;

		if (FolderType.Archive === iFolderType && sFromFolderFullName === getFolderInboxName()) {
			const newsletterUids = new Set,
				opened = MessageUserStore.message();
			messages.forEach(message => {
				if (opened?.folder === message?.folder && opened?.uid === message?.uid) {
					message = opened;
				}
				const hasUnsubscribe = message?.unsubsribeLinks?.().length
					|| /unsubscribe/i.test([
						message?.subject?.(), message?.preview, message?.plain?.(),
						message?.html?.(), message?.body?.textContent
					].join('\n'));
				if (message?.folder === sFromFolderFullName && hasUnsubscribe
					&& oUids.has(message.uid)
				) {
					newsletterUids.add(message.uid);
					message.threads?.().forEach(uid => newsletterUids.add(uid));
				}
			});
			// Keep threads together; mixed or off-page selections use ordinary Archive.
			if (oUids.size && [...oUids].every(uid => newsletterUids.has(uid))) {
				const account = AccountUserStore.email(),
					result = await setupSmartArchiveFolders(),
					target = result.complete && getFolderFromCacheList(result.folders.Newsletters);
				if (account !== AccountUserStore.email()) {
					return;
				}
				if (target?.selectable?.() && target.fullName !== sFromFolderFullName
					&& ![FolderUserStore.spamFolder(), FolderUserStore.trashFolder()].includes(target.fullName)
				) {
					MessagelistUserStore.moveMessages(sFromFolderFullName, oUids, target.fullName);
				} else {
					showScreenPopup(FolderSystemPopupView, [FolderType.Archive]);
				}
				return;
			}
		}

		switch (iFolderType) {
			case FolderType.Junk:
				oMoveFolder = getFolderFromCacheList(FolderUserStore.spamFolder());
				nSetSystemFoldersNotification = iFolderType;
				bDelete = bDelete || UNUSED_OPTION_VALUE === FolderUserStore.spamFolder();
				break;
			case FolderType.Inbox:
				oMoveFolder = getFolderFromCacheList(getFolderInboxName());
				break;
			case FolderType.Trash:
				oMoveFolder = getFolderFromCacheList(FolderUserStore.trashFolder());
				nSetSystemFoldersNotification = iFolderType;
				bDelete = bDelete/* || UNUSED_OPTION_VALUE === FolderUserStore.trashFolder()*/
					|| sFromFolderFullName === FolderUserStore.spamFolder()
					|| sFromFolderFullName === FolderUserStore.trashFolder();
				break;
			case FolderType.Archive:
				oMoveFolder = getFolderFromCacheList(FolderUserStore.archiveFolder());
				nSetSystemFoldersNotification = iFolderType;
				bDelete = false;
				break;
			// no default
		}

		if (bDelete) {
			showScreenPopup(AskPopupView, [
				i18n('POPUPS_ASK/DESC_WANT_DELETE_MESSAGES'),
				() => {
					MessagelistUserStore.moveMessages(sFromFolderFullName, oUids);
				}
			]);
		} else if (oMoveFolder && oMoveFolder.fullName !== sFromFolderFullName) {
			MessagelistUserStore.moveMessages(sFromFolderFullName, oUids, oMoveFolder.fullName);
		} else {
			showScreenPopup(FolderSystemPopupView, [nSetSystemFoldersNotification]);
		}
	}

	/**
	 * @param {string} folder
	 * @param {Array=} list = []
	 */
	folderInformation(folder, list) {
		folderInformation(folder, list);
	}

	logout() {
		PgpUserStore.forgetSessionSecrets();
		Remote.request('Logout', (iError, data) =>
			iError ? alert('Logout error: ' + getErrorMessage(iError, data))
				: rl.logoutReload(Settings.app('customLogoutLink'))
		);
	}

	bootstart() {
		super.bootstart();

		addEventListener('beforeunload', event => {
			if (arePopupsVisible() || (!SettingsUserStore.usePreviewPane() && MessageUserStore.message())) {
				event.preventDefault();
				return event.returnValue = i18n('POPUPS_ASK/EXIT_ARE_YOU_SURE');
			}
		}, {capture: true});
	}

	refresh() {
		initThemes();
		LanguageStore.language(SettingsGet('language'));
		this.start();
	}

	start() {
		if (SettingsGet('Auth')) {
			rl.setTitle(i18n('GLOBAL/LOADING'));

			SMAudio.notifications(!!SettingsGet('SoundNotification'));
			NotificationUserStore.enabled(!!SettingsGet('DesktopNotifications'));

			AccountUserStore.email(SettingsGet('Email'));

			SettingsUserStore.init();
			ContactUserStore.init();
			// Start loading the browser vault before an encrypted inbox item can open.
			PgpUserStore.init();

			MessagelistUserStore.primeInbox();
			loadFolders((success, error) => {
				try {
					if (success) {
						startScreens([
							MailBoxUserScreen,
							SettingsUserScreen
						]);

						if (SettingsUserStore.smartArchiveEnabled()) {
							setTimeout(() => setupSmartArchiveFolders().catch(error => console.warn(error)), 1000);
						}
						setRefreshFoldersInterval(SettingsGet('CheckMailInterval'));

						loadAccountsAndIdentities();
						initSnooze();

						setTimeout(() => {
							const cF = FolderUserStore.currentFolderFullName();
							getFolderInboxName() === cF || folderInformation(cF);
							FolderUserStore.hasCapability('LIST-STATUS') || folderInformationMultiply(true);
						}, 1000);

						setTimeout(() => Remote.request('AppDelayStart'), 35000);

						// add pointermove ?
						addEventsListener(doc, ['touchstart','mousemove','keydown'], SettingsUserStore.delayLogout, {passive:true});
						SettingsUserStore.delayLogout();

						// initLeftSideLayoutResizer
						setTimeout(() => {
							const left = elementById('rl-left'),
								fToggle = () =>
									setLayoutResizer(left, ClientSideKeyNameFolderListSize,
										(ThemeStore.isMobile() || leftPanelDisabled()) ? 0 : 'Width');
							if (left) {
								fToggle();
								leftPanelDisabled.subscribe(fToggle);
							}
						}, 1);

						setInterval(reloadTime, 60000);

							SMimeUserStore.loadCertificates();

						setTimeout(() => mailToHelper(SettingsGet('mailToEmail')), 500);
					} else {
						this.logout();
						alert('Folders error: ' + getErrorMessage(0, error))
					}
				} catch (e) {
					console.error(e);
				}
			}, true);
		} else {
			startScreens([LoginUserScreen]);
		}
	}

	showMessageComposer(params = [])
	{
		if (ComposeType.ForwardAsAttachment === params[0]) {
			showScreenPopup(ComposePopupView, params);
			return;
		}

		let msg = params[1];
		if (1 == arrayLength(msg)) {
			msg = msg[0];
		}
		if (msg?.decrypt) {
			return Promise.resolve()
				.then(async () => {
					// Every MessageModel has decrypt(), including ordinary plaintext mail.
					// Only unresolved OpenPGP content needs the browser vault to be ready.
					const needsPgpDecrypt = !msg.pgpDecrypted?.() && (msg.pgpEncrypted?.()
						|| PgpUserStore.isEncrypted(msg.plain?.())
						|| PgpUserStore.isEncrypted(msg.html?.()));
					if (needsPgpDecrypt && !await PgpUserStore.ready()) {
						throw Error('Unlock your OpenPGP keys to decrypt this message before replying or forwarding.');
					}
					return msg.decrypt();
				})
				.then(success => {
					const armorRemains = PgpUserStore.hasEncryptedArmor(msg.plain?.())
						|| PgpUserStore.hasEncryptedArmor(msg.html?.());
					if (success && !armorRemains) {
						showScreenPopup(ComposePopupView, params);
						return;
					}
					alert(i18n('CRYPTO/ERROR', {
						TYPE: 'OpenPGP',
						ERROR: msg.pgpEncrypted?.()?.error
							|| 'This encrypted message must be decrypted before you can reply or forward.'
					}));
				})
				.catch(error => alert(i18n('CRYPTO/ERROR', {
					TYPE: 'OpenPGP',
					ERROR: error?.message || 'This encrypted message has not been decrypted.'
				})));
		} else {
			showScreenPopup(ComposePopupView, params);
		}
	}
}

AskPopupView.password = function(sAskDesc, btnText, ask) {
	return new Promise(resolve => {
		this.showModal([
			sAskDesc,
			view => resolve({
				password:view.passphrase(),
				username:/*ask & 2 ? */view.username(),
				remember:/*ask & 4 ? */view.remember()
			}),
			() => resolve(null),
			true,
			ask || 1,
			btnText
		]);
	});
};

let cryptkeyPromptPromise = null,
	cryptkeyPromptDisabled = false;

AskPopupView.cryptkey = () => new Promise(resolve => {
	if (cryptkeyPromptDisabled) {
		resolve(false);
		return;
	}
	if (cryptkeyPromptPromise) {
		cryptkeyPromptPromise.then(resolve);
		return;
	}
	cryptkeyPromptPromise = new Promise(promptResolve => AskPopupView.showModal([
		i18n('CRYPTO/ASK_CRYPTKEY_PASS'),
		view => {
			let pass = view.passphrase();
			if (pass) {
				Remote.post('ResealCryptKey', null, {
					passphrase: pass
				}).then(response => {
					const success = !!response?.Result;
					cryptkeyPromptDisabled = !success;
					promptResolve(success);
				}).catch(e => {
					console.error(e);
					cryptkeyPromptDisabled = true;
					promptResolve(false);
				});
			} else {
				cryptkeyPromptDisabled = true;
				promptResolve(false);
			}
		},
		() => {
			cryptkeyPromptDisabled = true;
			promptResolve(false);
		},
		true,
		1,
		i18n('CRYPTO/DECRYPT')
	])).finally(() => cryptkeyPromptPromise = null);
	cryptkeyPromptPromise.then(resolve);
});
