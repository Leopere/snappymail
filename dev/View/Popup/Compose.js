import ko from 'ko';

import {
	Notifications,
	UploadErrorCode
} from 'Common/Enums';

import {
	ComposeType,
	FolderType
} from 'Common/EnumsUser';

import { pInt, isArray, arrayLength, b64Encode } from 'Common/Utils';
import { encodeHtml, htmlToPlain } from 'Common/Html';
import { HtmlEditor } from 'Common/HtmlEditor';
import { koArrayWithDestroy, addObservablesTo, addComputablesTo, addSubscribablesTo } from 'External/ko';

import { UNUSED_OPTION_VALUE } from 'Common/Consts';
import { folderInformation } from 'Common/Folders';
import { serverRequest } from 'Common/Links';
import { i18n, getNotification, getUploadErrorDescByCode, timestampToString } from 'Common/Translator';
import { setFolderETag } from 'Common/Cache';
import { SettingsCapa, SettingsGet, elementById, addShortcut, createElement } from 'Common/Globals';
//import { exitFullscreen, isFullscreen, toggleFullscreen } from 'Common/Fullscreen';

import { AppUserStore } from 'Stores/User/App';
import { SettingsUserStore } from 'Stores/User/Settings';
import { IdentityUserStore } from 'Stores/User/Identity';
import { AccountUserStore } from 'Stores/User/Account';
import { FolderUserStore } from 'Stores/User/Folder';

import { PgpUserStore } from 'Stores/User/Pgp';
import { OpenPGPUserStore } from 'Stores/User/OpenPGP';
import { MailvelopeUserStore } from 'Stores/User/Mailvelope';
//import { OpenPgpImportPopupView } from 'View/Popup/OpenPgpImport';
import { SMimeUserStore } from 'Stores/User/SMime';
import { Passphrases } from 'Storage/Passphrases';

import { MessageUserStore } from 'Stores/User/Message';
import { MessagelistUserStore } from 'Stores/User/Messagelist';

import Remote from 'Remote/User/Fetch';

import { ComposeAttachmentModel } from 'Model/ComposeAttachment';
import { EmailModel } from 'Model/Email';
import { IdentityModel } from 'Model/Identity';
import { MimeHeaderAutocryptModel } from 'Model/MimeHeaderAutocrypt';
import { addressparser } from 'Mime/Address';

import { decorateKoCommands, showScreenPopup } from 'Knoin/Knoin';
import { AbstractViewPopup } from 'Knoin/AbstractViews';

import { FolderSystemPopupView } from 'View/Popup/FolderSystem';
import { AskPopupView } from 'View/Popup/Ask';
import { ContactsPopupView } from 'View/Popup/Contacts';
import { KeyboardShortcutsHelpPopupView } from 'View/Popup/KeyboardShortcutsHelp';

/*
import { ThemeStore } from 'Stores/Theme';

let alreadyFullscreen;
*/
let oLastMessage;

const
	ScopeCompose = 'Compose',

	tpl = createElement('template'),

	normalizeEmail = email => IDN.toASCII((email || '').trim()).toLowerCase(),

	base64_encode = text => text ? b64Encode(text).match(/.{1,76}/g).join('\r\n') : '',

	getEmail = value => addressparser(value)[0]?.email || false,

	emailsFromAddressFields = fields =>
		fields.reduce((result, value) =>
			result.concat(addressparser(value).map(item => normalizeEmail(item.email)).filter(email => email))
		, []).validUnique(),

	/**
	 * @param {Array} aList
	 * @param {boolean} bFriendly
	 * @returns {string}
	 */
	emailArrayToStringLineHelper = (aList, bFriendly) =>
		aList.filter(item => item.email).map(item => item.toLine(bFriendly)).join(', '),

	reloadDraftFolder = () => {
		const draftsFolder = FolderUserStore.draftsFolder();
		if (draftsFolder && UNUSED_OPTION_VALUE !== draftsFolder) {
			setFolderETag(draftsFolder, '');
			if (FolderUserStore.currentFolderFullName() === draftsFolder) {
				MessagelistUserStore.reload(true);
			} else {
				folderInformation(draftsFolder);
			}
		}
	},

	findIdentity = addresses => {
		addresses = addresses.map(item => item.email);
		return IdentityUserStore.find(item => addresses.includes(item.email));
	},

	/**
	 * @param {Function} fKoValue
	 * @param {Array} emails
	 */
	addEmailsTo = (fKoValue, emails) => {
		if (arrayLength(emails)) {
			const value = fKoValue().trim(),
				values = emails.map(item => item ? item.toLine() : null)
					.validUnique();

			fKoValue(value + (value ? ', ' :  '') + values.join(', ').trim());
		}
	},

	isPlainEditor = () => 'Plain' === SettingsUserStore.editorDefaultType(),

	/**
	 * @param {string} prefix
	 * @param {string} subject
	 * @returns {string}
	 */
	replySubjectAdd = (prefix, subject) => {
		prefix = prefix.toUpperCase().trim();
		subject = subject.replace(/\s+/g, ' ').trim();

		let drop = false,
			re = 'RE' === prefix,
			fwd = 'FWD' === prefix;

		const parts = [],
			prefixIsRe = !fwd;

		if (subject) {
			subject.split(':').forEach(part => {
				const trimmedPart = part.trim();
				if (!drop && (/^(RE|FWD)$/i.test(trimmedPart) || /^(RE|FWD)[[(][\d]+[\])]$/i.test(trimmedPart))) {
					if (!re) {
						re = !!/^RE/i.test(trimmedPart);
					}

					if (!fwd) {
						fwd = !!/^FWD/i.test(trimmedPart);
					}
				} else {
					parts.push(part);
					drop = true;
				}
			});
		}

		if (prefixIsRe) {
			re = false;
		} else {
			fwd = false;
		}

		return ((prefixIsRe ? 'Re: ' : 'Fwd: ') + (re ? 'Re: ' : '')
			+ (fwd ? 'Fwd: ' : '') + parts.join(':').trim()).trim();
	};

ko.extenders.toggleSubscribe = (target, options) => {
	target.subscribe(options[1], options[0], 'beforeChange');
	target.subscribe(options[2], options[0]);
	return target;
};

class MimePart {
	constructor() {
		this.headers = {};
		this.body = '';
		this.boundary = '';
		this.children = [];
	}

	toString() {
		const hasSub = this.children.length,
			boundary = this.boundary || (this.boundary = 'part' + Jua.randomId()),
			headers = this.headers;
		if (hasSub && !headers['Content-Type'].includes(boundary)) {
			headers['Content-Type'] += `; boundary="${boundary}"`;
		}
		let result = Object.entries(headers).map(([key, value]) => `${key}: ${value}`).join('\r\n') + '\r\n';
		if (this.body) {
			result += '\r\n' + this.body.replace(/\r?\n/g, '\r\n');
		}
		if (hasSub) {
			this.children.forEach(part => result += '\r\n--' + boundary + '\r\n' + part);
			result += '\r\n--' + boundary + '--\r\n';
		}
		return result;
	}
}

export class ComposePopupView extends AbstractViewPopup {
	constructor() {
		super('Compose');

		const fEmailOutInHelper = (context, identity, name, isIn) => {
			const identityEmail = context && identity?.[name]();
			if (identityEmail && (isIn ? true : context[name]())) {
				let list = context[name]().trim().split(',');

				list = list.filter(email => {
					email = email.trim();
					return email && identityEmail.trim() !== email;
				});

				isIn && list.push(identityEmail);

				context[name](list.join(','));
			}
		};

		this.oEditor = null;

		this.sLastFocusedField = 'to';

		this.allowContacts = AppUserStore.allowContacts();
		this.allowIdentities = SettingsCapa('Identities');
		this.allowSpellcheck = SettingsUserStore.allowSpellcheck;

		addObservablesTo(this, {
			// bootstrap dropdown
			identitiesMenu: null,

			from: '',
			to: '',
			cc: '',
			bcc: '',
			replyTo: '',

			subject: '',

			isHtml: false,

			requestDsn: false,
			requestReadReceipt: false,
			requireTLS: false,
			markAsImportant: false,

			sendError: false,
			sendSuccessButSaveError: false,
			savedError: false,

			sendErrorDesc: '',
			savedErrorDesc: '',
			plaintextNotice: '',

			savedTime: 0,

			emptyToError: false,

			attachmentsInProcessError: false,
			attachmentsInErrorError: false,

			showCc: false,
			showBcc: false,
			showReplyTo: false,

			doSign: false,
			doEncrypt: false,

			draftsFolder: '',
			draftUid: 0,
			sending: false,
			saving: false,

			viewArea: 'body',

			attacheMultipleAllowed: false,
			addAttachmentEnabled: false,

			editorArea: null, // initDom

			currentIdentity: IdentityUserStore()[0]
		});

		// Used by ko.bindingHandlers.emailsTags
		['to','cc','bcc'].forEach(name => {
			this[name].focused = ko.observable(false);
			this[name].focused.subscribe(value => value && (this.sLastFocusedField = name));
		});

		this.attachments = koArrayWithDestroy();
		this.encryptOptions = koArrayWithDestroy();
		this.signOptions = koArrayWithDestroy();

		this.dragAndDropOver = ko.observable(false).extend({ debounce: 1 });
		this.dragAndDropVisible = ko.observable(false).extend({ debounce: 1 });

		this.currentIdentity.extend({
			toggleSubscribe: [
				this,
				(identity) => {
					fEmailOutInHelper(this, identity, 'bcc');
					fEmailOutInHelper(this, identity, 'replyTo');
				},
				(identity) => {
					fEmailOutInHelper(this, identity, 'bcc', true);
					fEmailOutInHelper(this, identity, 'replyTo', true);
				}
			]
		});

		this.doClose = this.doClose.debounce(200);

		this.iTimer = 0;
		this.plaintextFallbackPending = false;
		this.automaticOpenPgpPolicy = false;
		this.syncOpenPgpPolicyFromKeyring = () => {
			this.initSign();
			this.initEncrypt();
		};
		OpenPGPUserStore.publicKeys.subscribe(this.syncOpenPgpPolicyFromKeyring);
		OpenPGPUserStore.privateKeys.subscribe(this.syncOpenPgpPolicyFromKeyring);

		addComputablesTo(this, {
			canUnlockVault: () => 'locked' === OpenPGPUserStore.vaultState()
				&& OpenPGPUserStore.hasPublicKeyForEmails(this.messageRecipients()),

			sendButtonSuccess: () => !this.sendError() && !this.sendSuccessButSaveError(),

			savedTimeText: () =>
				this.savedTime() ? i18n('COMPOSE/SAVED_TIME', { TIME: this.savedTime().format('LT') }) : '',

			emptyToErrorTooltip: () => (this.emptyToError() ? i18n('COMPOSE/EMPTY_TO_ERROR_DESC') : ''),

			attachmentsErrorTooltip: () => {
				let result = '';
				switch (true) {
					case this.attachmentsInProcessError():
						result = i18n('COMPOSE/ATTACHMENTS_UPLOAD_ERROR_DESC');
						break;
					case this.attachmentsInErrorError():
						result = i18n('COMPOSE/ATTACHMENTS_ERROR_DESC');
						break;
					// no default
				}
				return result;
			},

			attachmentsInProcess: () => this.attachments.filter(item => item && !item.complete()),
			attachmentsInError: () => this.attachments.filter(item => item?.error()),

			attachmentsCount: () => this.attachments().length,
			attachmentsInErrorCount: () => this.attachmentsInError.length,
			attachmentsInProcessCount: () => this.attachmentsInProcess.length,
			isDraft: () => this.draftsFolder() && this.draftUid(),

			canEncrypt: () => this.encryptOptions().length,
			canMailvelope: () => this.encryptOptions.includes('Mailvelope'),
			canSign: () => this.signOptions().length,

			encryptOptionsText: () => this.encryptOptions().join(', '),
			signOptionsText: () => this.signOptions().map(o => o[0]).join(', '),

			identitiesOptions: () =>
				IdentityUserStore.map(item => ({
					item: item,
					optValue: item.id(),
					optText: item
				})),

			canBeSentOrSaved: () => !this.sending() && !this.saving()
		});

		addSubscribablesTo(this, {
			sendError: value => !value && this.sendErrorDesc(''),

			savedError: value => !value && this.savedErrorDesc(''),

			sendSuccessButSaveError: value => !value && this.savedErrorDesc(''),

			currentIdentity: value => {
				if (value) {
					this.from(value.toString());
					this.doEncrypt(value.pgpEncrypt() || SettingsUserStore.pgpEncrypt());
					this.doSign(value.pgpSign() || SettingsUserStore.pgpSign());
					this.syncAutomaticOpenPgpPolicy();
				}
			},

			from: () => {
				this.initSign();
				this.initEncrypt();
			},

			cc: value => {
				if (false === this.showCc() && value.length) {
					this.showCc(true);
				}
				this.initEncrypt();
			},

			bcc: value => {
				if (false === this.showBcc() && value.length) {
					this.showBcc(true);
				}
				this.initEncrypt();
			},

			replyTo: value => {
				if (false === this.showReplyTo() && value.length) {
					this.showReplyTo(true);
				}
			},

			attachmentsInErrorCount: value => {
				if (0 === value) {
					this.attachmentsInErrorError(false);
				}
			},

			to: value => {
				if (this.emptyToError() && value.length) {
					this.emptyToError(false);
				}
				this.initEncrypt();
			},

			attachmentsInProcess: value => {
				if (this.attachmentsInProcessError() && arrayLength(value)) {
					this.attachmentsInProcessError(false);
				}
			},

			viewArea: value => {
				if (!this.mailvelope && 'mailvelope' == value) {
					/**
					 * Creates an iframe with an editor for a new encrypted mail.
					 * The iframe will be injected into the container identified by selector.
					 * https://mailvelope.github.io/mailvelope/Editor.html
					 */
					let armored = oLastMessage && oLastMessage.body.classList.contains('mailvelope'),
						text = armored ? oLastMessage.plain() : this.oEditor.getData(),
						draft = this.isDraft(),
						encrypted = PgpUserStore.isEncrypted(text),
						size = SettingsGet('phpUploadSizes')['post_max_size'],
						quota = pInt(size);
					switch (size.slice(-1)) {
						case 'G': quota *= 1024; // fallthrough
						case 'M': quota *= 1024; // fallthrough
						case 'K': quota *= 1024;
					}
					// Issue: can't select signing key
//					this.doSign(this.doSign() || confirm('Sign this message?'));
					mailvelope.createEditorContainer('#mailvelope-editor', PgpUserStore.mailvelopeKeyring, {
						// https://mailvelope.github.io/mailvelope/global.html#EditorContainerOptions
						quota: Math.max(2048, (quota / 1024)) - 48, // (text + attachments) limit in kilobytes
						armoredDraft: (encrypted && draft) ? text : '', // Ascii Armored PGP Text Block
						predefinedText: encrypted ? '' : (this.oEditor.isHtml() ? htmlToPlain(text) : text),
						quotedMail: (encrypted && !draft) ? text : '', // Ascii Armored PGP Text Block mail that should be quoted
/*
						quotedMailIndent: true, // if true the quoted mail will be indented (default: true)
						quotedMailHeader: '', // header to be added before the quoted mail
						keepAttachments: false, // add attachments of quotedMail to editor (default: false)
						// Issue: can't select signing key
						signMsg: this.doSign()
*/
					}).then(editor => this.mailvelope = editor);
				}
			}
		});

		decorateKoCommands(this, {
			sendCommand: self => self.canBeSentOrSaved(),
			saveCommand: self => self.canBeSentOrSaved(),
			deleteCommand: self => self.isDraft(),
			skipCommand: self => self.canBeSentOrSaved(),
			contactsCommand: self => self.allowContacts
		});

		this.from(IdentityUserStore()[0].toString());
	}

	sentFolder()
	{
		let sSentFolder = this.currentIdentity()?.sentFolder?.() || FolderUserStore.sentFolder();
		if (SettingsUserStore.replySameFolder()) {
			if (
				3 === arrayLength(this.aDraftInfo) &&
				this.aDraftInfo[2]?.length
			) {
				sSentFolder = this.aDraftInfo[2];
			}
		}
		return UNUSED_OPTION_VALUE === sSentFolder ? null : sSentFolder;
	}

	sendCommand() {
		this.attachmentsInProcessError(false);
		this.attachmentsInErrorError(false);
		this.emptyToError(false);

		if (this.attachmentsInProcess().length) {
			this.attachmentsInProcessError(true);
			this.attachmentsArea();
		} else if (this.attachmentsInError().length) {
			this.attachmentsInErrorError(true);
			this.attachmentsArea();
		}

		if (!this.to().trim() && !this.cc().trim() && !this.bcc().trim()) {
			this.emptyToError(true);
		}

		if (!this.emptyToError() && !this.attachmentsInErrorError() && !this.attachmentsInProcessError()) {
			const sSentFolder = this.sentFolder();
			if ('' === sSentFolder) {
				showScreenPopup(FolderSystemPopupView, [FolderType.Sent]);
			} else {
				const sendError = e => {
					console.error(e);
					this.sendError(true);
					this.sendErrorDesc(e);
					this.sending(false);
				};
				const sendFailed = (iError, data) => {
					this.sendError(true);
					this.sendErrorDesc(
						getNotification(iError, data?.message, Notifications.CantSendMessage)
						+ "\n" + (data?.messageAdditional || data?.message)
					);
				};
				try {
					this.sendError(false);
					this.sending(true);

					const sendMessage = params => {
						Remote.request('SendMessage',
							(iError, data) => {
								this.sending(false);
								if (iError) {
/*
									if (Notifications.AuthError === iError && !params.auth) {
										AskPopupView.password('SMTP login', 'retry', 3).then(result => {
											if (result) {
												this.sending(true);
												params.auth = result;
												sendMessage(params);
											} else {
												sendFailed(iError, data);
											}
										});
									} else
*/
									if (Notifications.CantSaveMessage === iError) {
										this.sendSuccessButSaveError(true);
										let msg = i18n('COMPOSE/SAVED_ERROR_ON_SEND');
										if (data?.messageAdditional) {
											msg = msg + "\n" + data?.messageAdditional;
										}
										this.savedErrorDesc(msg);
									} else {
										this.sendError(true);
										sendFailed(iError, data);
										// S/MIME retains a separate local passphrase cache.
										'S/MIME' === params.sign && Passphrases.delete(this.currentIdentity());
										}
								} else {
									if (arrayLength(this.aDraftInfo) > 0) {
										const flag = {
											'reply': '\\answered',
											'forward': '$forwarded'
										}[this.aDraftInfo[0]];
										if (flag) {
											const aFlags = oLastMessage.flags();
											if (aFlags.indexOf(flag) === -1) {
												aFlags.push(flag);
												oLastMessage.flags(aFlags);
											}
										}
									}
									this.close();
								}
								setFolderETag(this.draftsFolder(), '');
								setFolderETag(params.saveFolder, '');
								if (3 === arrayLength(this.aDraftInfo)) {
									setFolderETag(this.aDraftInfo[2], '');
								}
								reloadDraftFolder();
							},
							params,
							30000
						);
					};
					const confirmPlaintextSend = params => {
						if (!this.plaintextFallbackPending) {
							sendMessage(params);
							return;
						}
						if (this.canUnlockVault()) {
							this.plaintextNotice('');
							this.promptVaultUnlock(
								() => this.getMessageRequestParams(sSentFolder).then(confirmPlaintextSend).catch(sendError),
								() => sendMessage(params)
							);
							return;
						}
						showScreenPopup(AskPopupView, [
							i18n(
								'COMPOSE/OPENPGP_PLAINTEXT_CONFIRMATION',
								null,
								'OpenPGP could not protect this message. Send it in plaintext?'
							),
							() => sendMessage(params),
							() => this.sending(false),
							'.buttonNo',
							0,
							i18n('COMPOSE/OPENPGP_SEND_PLAINTEXT', null, 'Send plaintext'),
							i18n('GLOBAL/CANCEL')
						]);
					};

					this.getMessageRequestParams(sSentFolder)
						.then(confirmPlaintextSend)
						.catch(sendError);
				} catch (e) {
					sendError(e);
				}
			}
		}
	}

	saveCommand() {
		if (!this.saving() && !this.sending()) {
			if (FolderUserStore.draftsFolderNotEnabled()) {
				showScreenPopup(FolderSystemPopupView, [FolderType.Drafts]);
			} else {
				this.savedError(false);
				this.saving(true);
				this.autosaveStart();
				this.getMessageRequestParams(FolderUserStore.draftsFolder(), 1).then(params => {
					Remote.request('SaveMessage',
						(iError, oData) => {
							let result = false;

							this.saving(false);

							if (!iError) {
								if (oData.Result.folder && oData.Result.uid) {
									result = true;

									if (this.bFromDraft) {
										const message = MessageUserStore.message();
										if (message && this.draftsFolder() === message.folder && this.draftUid() == message.uid) {
											MessageUserStore.message(null);
										}
									}

									this.draftsFolder(oData.Result.folder);
									this.draftUid(oData.Result.uid);

									this.savedTime(new Date);

									if (this.bFromDraft) {
										setFolderETag(this.draftsFolder(), '');
									}
									setFolderETag(FolderUserStore.draftsFolder(), '');
								}
							}

							if (!result) {
								this.savedError(true);
								this.savedErrorDesc(getNotification(Notifications.CantSaveMessage));
							}

							reloadDraftFolder();
						},
						params,
						200000
					);
				}).catch(e => {
					this.saving(false);
					this.savedError(true);
					this.savedErrorDesc(getNotification(Notifications.CantSaveMessage) + ': ' + e);
				});
			}
		}
	}

	deleteCommand() {
		AskPopupView.hidden()
		&& showScreenPopup(AskPopupView, [
			i18n('POPUPS_ASK/DESC_WANT_DELETE_MESSAGES'),
			() => {
				const
					sFromFolderFullName = this.draftsFolder(),
					oUids = new Set([this.draftUid()]);
				MessagelistUserStore.moveMessages(sFromFolderFullName, oUids);
				this.close();
			}
		]);
	}

	onClose() {
		this.skipCommand();
		return false;
	}

	skipCommand() {
		ComposePopupView.inEdit(true);

		if (!FolderUserStore.draftsFolderNotEnabled() && SettingsUserStore.allowDraftAutosave()) {
			this.saveCommand();
		}

		this.doClose();
	}

	contactsCommand() {
		if (this.allowContacts) {
			this.skipCommand();
			setTimeout(() => {
				showScreenPopup(ContactsPopupView, [true, this.sLastFocusedField]);
			}, 200);
		}
	}

	autosaveStart() {
		clearTimeout(this.iTimer);
		this.iTimer = setTimeout(()=>{
			if (this.modalVisible()
				&& !FolderUserStore.draftsFolderNotEnabled()
				&& SettingsUserStore.allowDraftAutosave()
				&& !this.isEmptyForm(false)
				&& !this.savedError()
			) {
				this.saveCommand();
			}

			this.autosaveStart();
		}, 60000);
	}

	// getAutocomplete
	emailsSource(value, fResponse) {
		Remote.abort('Suggestions').request('Suggestions',
			(iError, data) => {
				if (!iError && isArray(data.Result)) {
					fResponse(
						data.Result.map(item => (item?.[0] ? (new EmailModel(item[0], item[1])).toLine() : null))
						.filter(v => v)
					);
				} else if (Notifications.RequestAborted !== iError) {
					fResponse([]);
				}
			},
			{
				Query: value
//				,Page: 1
			}
		);
	}

	selectIdentity(identity) {
		identity = identity?.item;
		if (identity) {
			this.currentIdentity(identity);
			this.setSignature(identity);
		}
	}

	onHide() {
		// Stop autosave
		clearTimeout(this.iTimer);

		ComposePopupView.inEdit() || this.reset();

		this.to.focused(false);

//		alreadyFullscreen || exitFullscreen();
	}

	dropMailvelope() {
		if (this.mailvelope) {
			elementById('mailvelope-editor').textContent = '';
			this.mailvelope = null;
		}
	}

	editor(fOnInit) {
		if (fOnInit && this.editorArea()) {
			if (this.oEditor) {
				fOnInit(this.oEditor);
			} else {
				// setTimeout(() => {
				this.oEditor = new HtmlEditor(
					this.editorArea(),
					() => fOnInit(this.oEditor),
					bHtml => this.isHtml(!!bHtml)
				);
				// }, 1000);
			}
		}
	}

	setSignature(identity, msgComposeType) {
		if (identity && ComposeType.Draft !== msgComposeType && ComposeType.EditAsNew !== msgComposeType) {
			this.editor(editor => {
				let signature = identity.signature() || '',
					isHtml = signature.startsWith(':HTML:'),
					fromLine = oLastMessage ? emailArrayToStringLineHelper(oLastMessage.from, true) : '';
				if (fromLine) {
					signature = signature.replace(/{{FROM-FULL}}/g, fromLine);
					if (!fromLine.includes(' ') && 0 < fromLine.indexOf('@')) {
						fromLine = fromLine.replace(/@\S+/, '');
					}
					signature = signature.replace(/{{FROM}}/g, fromLine);
				}
				signature = (isHtml ? signature.slice(6) : signature)
					.replace(/\r/g, '')
					.replace(/\s{1,2}?{{FROM}}/g, '')
					.replace(/\s{1,2}?{{FROM-FULL}}/g, '')
					.replace(/{{DATE}}/g, new Date().format({dateStyle: 'full', timeStyle: 'short'}))
					.replace(/{{TIME}}/g, new Date().format('LT'))
					.replace(/{{MOMENT:[^}]+}}/g, '');
				signature.length && editor.setSignature(signature, isHtml, !!identity.signatureInsertBefore());
			});
		}
	}

	/**
	 * @param {string=} type = ComposeType.Empty
	 * @param {?MessageModel|Array=} oMessageOrArray = null
	 * @param {Array=} aToEmails = null
	 * @param {Array=} aCcEmails = null
	 * @param {Array=} aBccEmails = null
	 * @param {string=} sCustomSubject = null
	 * @param {string=} sCustomPlainText = null
	 */
	onShow(type, oMessageOrArray, aToEmails, aCcEmails, aBccEmails, sCustomSubject, sCustomPlainText) {
		this.autosaveStart();

		this.viewModelDom.dataset.wysiwyg = SettingsUserStore.editorDefaultType();

		let options = {
			mode: type || ComposeType.Empty,
			to:  aToEmails,
			cc:  aCcEmails,
			bcc: aBccEmails,
			subject: sCustomSubject,
			text: sCustomPlainText
		};
		if (1 < arrayLength(oMessageOrArray)) {
			options.messages = oMessageOrArray;
		} else {
			options.message = isArray(oMessageOrArray) ? oMessageOrArray[0] : oMessageOrArray;
		}

		if (ComposePopupView.inEdit()) {
			if (ComposeType.Empty !== options.mode) {
				showScreenPopup(AskPopupView, [
					i18n('COMPOSE/DISCARD_UNSAVED_DATA'),
					() => this.initOnShow(options),
					null,
					false
				]);
			} else {
				addEmailsTo(this.to, aToEmails);
				addEmailsTo(this.cc, aCcEmails);
				addEmailsTo(this.bcc, aBccEmails);

				if (sCustomSubject && !this.subject()) {
					this.subject(sCustomSubject);
				}
			}
		} else {
			this.initOnShow(options);
		}

		ComposePopupView.inEdit(false);
		// Chrome bug #298
//		alreadyFullscreen = isFullscreen();
//		alreadyFullscreen || (ThemeStore.isMobile() && toggleFullscreen());
	}

	/**
	 * @param {object} options
	 */
	initOnShow(options) {

		const
//			excludeEmail = new Set(),
			excludeEmail = {},
			mEmail = AccountUserStore.email();

		oLastMessage = options.message;

		if (mEmail) {
//			excludeEmail.add(mEmail);
			excludeEmail[mEmail] = true;
		}

		this.reset();

		let identity = null;
		if (oLastMessage) {
			switch (options.mode) {
				case ComposeType.Reply:
				case ComposeType.ReplyAll:
				case ComposeType.Forward:
				case ComposeType.ForwardAsAttachment:
					identity = findIdentity(oLastMessage.to.concat(oLastMessage.cc, oLastMessage.bcc))
						|| findIdentity(oLastMessage.from)
						/* || findIdentity(oLastMessage.deliveredTo)*/;
					break;
				case ComposeType.Draft:
					identity = findIdentity(oLastMessage.from.concat(oLastMessage.replyTo));
					break;
				// no default
//				case ComposeType.Empty:
			}
		}
		// Set from custom email
		if (!identity
			&& oLastMessage && (ComposeType.Reply === options.mode || ComposeType.ReplyAll === options.mode)
			&& 1 === oLastMessage.to.length
//			&& mEmail.includes(oLastMessage.to[0].domain)
		) {
			identity = new IdentityModel;
			identity.name = oLastMessage.to[0].name;
			identity.email = oLastMessage.to[0].email;
		}
		identity = identity || IdentityUserStore()[0];
		if (identity) {
//			excludeEmail.add(identity.email);
			excludeEmail[identity.email] = true;
		}

		if (arrayLength(options.to)) {
			this.to(emailArrayToStringLineHelper(options.to));
		}

		if (arrayLength(options.cc)) {
			this.cc(emailArrayToStringLineHelper(options.cc));
		}

		if (arrayLength(options.bcc)) {
			this.bcc(emailArrayToStringLineHelper(options.bcc));
		}

		if (options.mode && oLastMessage) {
			let usePlain,
				sCc = '',
				sDate = timestampToString(oLastMessage.dateTimestamp(), 'FULL'),
				sSubject = oLastMessage.subject(),
				sText = '',
				aDraftInfo = oLastMessage.draftInfo;

			switch (options.mode) {
				case ComposeType.Reply:
				case ComposeType.ReplyAll: {
//					if (1 == oLastMessage.to.length) {
//						setTimeout(() => this.from(emailArrayToStringLineHelper(oLastMessage.to)), 1);
//					}
					if (ComposeType.Reply === options.mode) {
						this.to(emailArrayToStringLineHelper(oLastMessage.replyEmails(excludeEmail)));
					} else {
						let parts = oLastMessage.replyAllEmails(excludeEmail);
						this.to(emailArrayToStringLineHelper(parts[0]));
						this.cc(emailArrayToStringLineHelper(parts[1]));
					}
					this.subject(replySubjectAdd('Re', sSubject));
					this.prepareMessageAttachments(oLastMessage, options.mode);
					this.aDraftInfo = ['reply', oLastMessage.uid, oLastMessage.folder];
					this.sInReplyTo = oLastMessage.messageId;
					this.sReferences = (oLastMessage.references + ' ' + oLastMessage.messageId).trim();
					oLastMessage.headers().valuesByName('autocrypt').forEach(value => {
						let autocrypt = new MimeHeaderAutocryptModel(value);
						if (autocrypt.addr && autocrypt.keydata) {
							PgpUserStore.hasPublicKeyForEmails([autocrypt.addr])
							|| PgpUserStore.importKey(autocrypt.pem(), true, true)
//							|| showScreenPopup(OpenPgpImportPopupView, [autocrypt.pem()])
						}
					});
				} break;

				case ComposeType.Forward:
				case ComposeType.ForwardAsAttachment:
					this.subject(replySubjectAdd('Fwd', sSubject));
					this.prepareMessageAttachments(oLastMessage, options.mode);
					this.aDraftInfo = ['forward', oLastMessage.uid, oLastMessage.folder];
					this.sInReplyTo = oLastMessage.messageId;
					this.sReferences = (oLastMessage.references + ' ' + oLastMessage.messageId).trim();
					break;

				case ComposeType.Draft:
					this.bFromDraft = true;
					this.draftsFolder(oLastMessage.folder);
					this.draftUid(oLastMessage.uid);
					// fallthrough
				case ComposeType.EditAsNew:
					this.to(emailArrayToStringLineHelper(oLastMessage.to));
					this.cc(emailArrayToStringLineHelper(oLastMessage.cc));
					this.bcc(emailArrayToStringLineHelper(oLastMessage.bcc));
					this.replyTo(emailArrayToStringLineHelper(oLastMessage.replyTo));
					this.subject(sSubject);
					this.prepareMessageAttachments(oLastMessage, options.mode);
					this.aDraftInfo = 3 === arrayLength(aDraftInfo) ? aDraftInfo : null;
					this.sInReplyTo = oLastMessage.inReplyTo;
					this.sReferences = oLastMessage.references;
					break;

//				case ComposeType.Empty:
//					break;
				// no default
			}

			// https://github.com/the-djmaze/snappymail/issues/491
			tpl.innerHTML = oLastMessage.bodyAsHTML();
			tpl.content.querySelectorAll('img').forEach(img => {
				img.src || img.dataset.xSrc || img.replaceWith(img.alt || img.title)
			});
			sText = tpl.innerHTML.trim();

			switch (options.mode) {
				case ComposeType.Reply:
				case ComposeType.ReplyAll:
					sText = '<br><br><p>'
						+ i18n('COMPOSE/REPLY_MESSAGE_TITLE', { DATETIME: sDate, EMAIL: oLastMessage.from.toString(false, true) })
						+ ':</p><blockquote>'
						+ sText.trim()
						+ '</blockquote>';
					break;

				case ComposeType.Forward:
					sCc = oLastMessage.cc.toString(false, true);
					sText = '<br><br><p>' + i18n('COMPOSE/FORWARD_MESSAGE_TOP_TITLE') + '</p><div>'
						+ i18n('GLOBAL/FROM') + ': ' + oLastMessage.from.toString(false, true)
						+ '<br>'
						+ i18n('GLOBAL/TO') + ': ' + oLastMessage.to.toString(false, true)
						+ (sCc.length ? '<br>' + i18n('GLOBAL/CC') + ': ' + sCc : '')
						+ '<br>'
						+ i18n('COMPOSE/FORWARD_MESSAGE_TOP_SENT')
						+ ': '
						+ encodeHtml(sDate)
						+ '<br>'
						+ i18n('GLOBAL/SUBJECT')
						+ ': '
						+ encodeHtml(sSubject)
						+ '<br><br>'
						+ sText.trim()
						+ '</div>';
					break;

				case ComposeType.ForwardAsAttachment:
					sText = '';
					break;

				default:
					usePlain = PgpUserStore.isEncrypted(sText) || isPlainEditor() || !oLastMessage.isHtml();
					if (usePlain) {
						sText = oLastMessage.plain();
					}
			}

			this.editor(editor => {
				usePlain ? (editor.modePlain() | editor.setPlain(sText)) : editor.setHtml(sText);
				this.setSignature(identity, options.mode);
				this.setFocusInPopup();
			});
		} else if (ComposeType.Empty === options.mode) {
			this.subject(null != options.subject ? '' + options.subject : '');
			this.editor(editor => {
				editor.setHtml(options.text ? '' + options.text : '');
				isPlainEditor() && editor.modePlain();
				this.setSignature(identity);
				this.setFocusInPopup();
			});
		} else if (options.messages) {
			options.messages.forEach(item => this.addMessageAsAttachment(item));
			this.editor(editor => {
				isPlainEditor() ? editor.setPlain('') : editor.setHtml('');
				this.setSignature(identity, options.mode);
				this.setFocusInPopup();
			});
		} else {
			this.setFocusInPopup();
		}

		// item.cId item.isInline item.isLinked
		const downloads = this.attachments.filter(item => item && !item.tempName()).map(item => item.id);
		if (arrayLength(downloads)) {
			Remote.request('MessageUploadAttachments',
				(iError, oData) => {
					const result = oData?.Result;
					downloads.forEach((id, index) => {
						const attachment = this.getAttachmentById(id);
						if (attachment) {
							attachment
								.waiting(false)
								.uploading(false)
								.complete(true);
							if (iError || !result?.[index]) {
								attachment.error(getUploadErrorDescByCode(UploadErrorCode.NoFileUploaded));
							} else {
								attachment.tempName(result[index].tempName);
								attachment.type(result[index].mimeType);
							}
						}
					});
				},
				{
					attachments: downloads
				},
				999000
			);
		}

		this.currentIdentity(identity);
	}

	setFocusInPopup() {
		setTimeout(() => {
			// The editor may finish loading after the user has started typing.
			const active = document.activeElement;
			if (!this.viewModelDom.open || (this.viewModelDom.contains(active)
				&& active.matches('input, textarea, [contenteditable="true"]'))) {
				return;
			}
			if (!this.to()) {
				this.to.focused(true);
			} else if (!this.subject()) {
				this.viewModelDom.querySelector('input[name="subject"]').focus();
			} else {
				this.oEditor?.focus();
			}
		}, 100);
	}

	doClose() {
		if (AskPopupView.hidden()) {
			if (ComposePopupView.inEdit() || (this.isEmptyForm() && !this.draftUid())) {
				this.close();
			} else {
				showScreenPopup(AskPopupView, [
					i18n('POPUPS_ASK/DESC_WANT_CLOSE_THIS_WINDOW'),
					() => this.close()
				]);
			}
		}
	}

	onBuild(dom) {
		// initUploader
		const toggleOption = option => {
				option(!option());
				return false;
			},
			oJua = new Jua({
				action: serverRequest('Upload'),
				clickElement: dom.querySelector('#composeUploadButton'),
				dragAndDropElement: dom.querySelector('.b-attachment-place')
			}),
			attachmentSizeLimit = pInt(SettingsGet('attachmentLimit'));

		oJua
			.on('onDragEnter', () => {
				this.dragAndDropOver(true);
			})
			.on('onDragLeave', () => {
				this.dragAndDropOver(false);
			})
			.on('onBodyDragEnter', () => {
				this.attachmentsArea();
				this.dragAndDropVisible(true);
			})
			.on('onBodyDragLeave', () => {
				this.dragAndDropVisible(false);
			})
			.on('onProgress', (id, loaded, total) => {
				let item = this.getAttachmentById(id);
				if (item) {
					item.progress(Math.floor((loaded / total) * 100));
				}
			})
			.on('onSelect', (sId, oData) => {
				this.dragAndDropOver(false);

				const
					size = pInt(oData.size, null),
					attachment = new ComposeAttachmentModel(
						sId,
						oData.fileName ? oData.fileName.toString() : '',
						size
					);

				this.addAttachment(attachment, 1, oJua);

				if (0 < size && 0 < attachmentSizeLimit && attachmentSizeLimit < size) {
					attachment
						.waiting(false)
						.uploading(true)
						.complete(true)
						.error(i18n('UPLOAD/ERROR_FILE_IS_TOO_BIG'));

					return false;
				}

				return true;
			})
			.on('onStart', id => {
				let item = this.getAttachmentById(id);
				if (item) {
					item
						.waiting(false)
						.uploading(true)
						.complete(false);
				}
			})
			.on('onComplete', (id, result, data) => {
				const attachment = this.getAttachmentById(id),
					response = data?.Result || {},
					errorCode = response.code,
					attachmentJson = result && response.Attachment;

				let error = '';
				if (null != errorCode) {
					error = getUploadErrorDescByCode(errorCode);
				} else if (!attachmentJson) {
					error = i18n('UPLOAD/ERROR_UNKNOWN');
				}

				if (attachment) {
					if (error) {
						attachment
							.waiting(false)
							.uploading(false)
							.complete(true)
							.error(error + '\n' + response.message);
					} else if (attachmentJson) {
						attachment
							.waiting(false)
							.uploading(false)
							.complete(true);
						attachment.fileName(attachmentJson.name);
						attachment.size(attachmentJson.size ? pInt(attachmentJson.size) : 0);
						attachment.tempName(attachmentJson.tempName ? attachmentJson.tempName : '');
						attachment.isInline = false;
						attachment.type(attachmentJson.mimeType);
					}
				}
			});

		this.addAttachmentEnabled(true);

		addShortcut('q', 'meta', ScopeCompose, ()=>false);
		addShortcut('w', 'meta', ScopeCompose, ()=>false);

		addShortcut('m', 'meta', ScopeCompose, () => {
			this.identitiesMenu().ddBtn.toggle();
			return false;
		});

		addShortcut('arrowdown', 'meta', ScopeCompose, () => {
			this.skipCommand();
			return false;
		});

		addShortcut('s', 'meta', ScopeCompose, () => {
			this.saveCommand();
			return false;
		});
		addShortcut('save', '', ScopeCompose, () => {
			this.saveCommand();
			return false;
		});

		addShortcut('enter', 'meta', ScopeCompose, () => {
//			if (SettingsUserStore.allowCtrlEnterOnCompose()) {
				this.sendCommand();
				return false;
//			}
		});
		addShortcut('mailsend', '', ScopeCompose, () => {
			this.sendCommand();
			return false;
		});

		addShortcut('escape,close', 'shift', ScopeCompose, () => {
			this.doClose();
			return false;
		});

		addShortcut('f1,help', '', ScopeCompose, () => {
			showScreenPopup(KeyboardShortcutsHelpPopupView);
			return false;
		});

		addShortcut('o', 'alt', ScopeCompose, () => {
			this.contactsCommand();
			return false;
		});

		addShortcut('b', 'alt', ScopeCompose, () => toggleOption(this.showBcc));
		addShortcut('c', 'alt', ScopeCompose, () => toggleOption(this.showCc));
		addShortcut('r', 'alt', ScopeCompose, () => toggleOption(this.showReplyTo));
		addShortcut('i', 'alt', ScopeCompose, () => toggleOption(this.markAsImportant));
		addShortcut('t', 'alt', ScopeCompose, () => toggleOption(this.requireTLS));
		addShortcut('l', 'alt', ScopeCompose, () => toggleOption(this.requestReadReceipt));
		addShortcut('d', 'alt', ScopeCompose, () => toggleOption(this.requestDsn));
		addShortcut('a', 'alt', ScopeCompose, () => {
			this.attachmentsArea();
			return false;
		});

		this.editor(editor => editor[isPlainEditor()?'modePlain':'modeWysiwyg']());
	}

	/**
	 * @param {string} id
	 * @returns {?Object}
	 */
	getAttachmentById(id) {
		return this.attachments.find(item => item && id === item.id);
	}

	/**
	 * @param {MessageModel} message
	 */
	addMessageAsAttachment(message) {
		if (message) {
			const attachment = new ComposeAttachmentModel(
				message.requestHash,
				message.subject() /*+ '-' + Jua.randomId()*/ + '.eml',
				message.size
			);
			attachment.fromMessage = true;
			attachment.complete(true);
			this.addAttachment(attachment);
		}
	}

	addAttachment(attachment, view, oJua) {
		oJua || attachment.waiting(false).uploading(true);
		attachment.cancel = () => {
			this.attachments.remove(attachment);
			oJua?.cancel(attachment.id);
		};
		this.attachments.push(attachment);
		view && this.attachmentsArea();
	}

	/**
	 * @param {string} id
	 * @param {string} name
	 * @param {number} size
	 * @returns {ComposeAttachmentModel}
	 */
	addAttachmentHelper(id, name, size) {
		const attachment = new ComposeAttachmentModel(id, name, size);
		this.addAttachment(attachment, 1);
		return attachment;
	}

	/**
	 * @param {MessageModel} message
	 * @param {string} type
	 */
	prepareMessageAttachments(message, type) {
		if (message) {
			let reply = [ComposeType.Reply, ComposeType.ReplyAll].includes(type);
			if (reply || [ComposeType.Forward, ComposeType.Draft, ComposeType.EditAsNew].includes(type)) {
				// item instanceof AttachmentModel
				message.attachments.forEach(item => {
					if (!reply || item.isLinked()) {
						const attachment = new ComposeAttachmentModel(
							item.download,
							item.fileName,
							item.estimatedSize,
							item.isInline(),
							item.isLinked(),
							item.cId,
							item.contentLocation
						);
						attachment.fromMessage = true;
						attachment.type(item.mimeType);
						this.addAttachment(attachment);
					}
				});
			} else if (ComposeType.ForwardAsAttachment === type) {
				this.addMessageAsAttachment(message);
			}
		}
	}

	/**
	 * @param {boolean=} includeAttachmentInProgress = true
	 * @returns {boolean}
	 */
	isEmptyForm(includeAttachmentInProgress = true) {
		const withoutAttachment = includeAttachmentInProgress
			? !this.attachments.length
			: !this.attachments.some(item => item?.complete());

		return (
			!this.to.length &&
			!this.cc.length &&
			!this.bcc.length &&
			!this.replyTo.length &&
			!this.subject.length &&
			withoutAttachment &&
			(!this.oEditor || !this.oEditor.getData())
		);
	}

	reset() {
		this.to('');
		this.cc('');
		this.bcc('');
		this.replyTo('');
		this.subject('');

		this.requestDsn(SettingsUserStore.requestDsn());
		this.requestReadReceipt(SettingsUserStore.requestReadReceipt());
		this.requireTLS(SettingsUserStore.requireTLS());
		this.markAsImportant(false);

		this.bodyArea();

		this.aDraftInfo = null;
		this.sInReplyTo = '';
		this.bFromDraft = false;
		this.sReferences = '';

		this.sendError(false);
		this.sendSuccessButSaveError(false);
		this.savedError(false);
		this.plaintextNotice('');
		this.plaintextFallbackPending = false;
		this.savedTime(0);
		this.emptyToError(false);
		this.attachmentsInProcessError(false);

		this.showCc(false);
		this.showBcc(false);
		this.showReplyTo(false);

		this.automaticOpenPgpPolicy = false;
		this.doSign(SettingsUserStore.pgpSign());
		this.doEncrypt(SettingsUserStore.pgpEncrypt());

		this.attachments([]);

		this.dragAndDropOver(false);
		this.dragAndDropVisible(false);

		this.draftsFolder('');
		this.draftUid(0);

		this.sending(false);
		this.saving(false);

		this.oEditor?.clear();

		this.dropMailvelope();
	}

	attachmentsArea() {
		this.viewArea('attachments');
	}
	bodyArea() {
		this.viewArea('body');
	}

	allRecipients() {
		return this.messageRecipients();
	}

	encryptionRecipients() {
		const sender = normalizeEmail(getEmail(this.from()));
		return [sender].concat(this.messageRecipients()).validUnique();
	}

	messageRecipients() {
		return emailsFromAddressFields([this.to(), this.cc(), this.bcc()]);
	}

	promptVaultUnlock(sendEncrypted, sendPlaintext) {
		showScreenPopup(AskPopupView, [
			i18n('COMPOSE/VAULT_PROMPT'),
			sendEncrypted,
			() => this.sending(false),
			true, 1,
			i18n(sendEncrypted ? 'COMPOSE/VAULT_SEND' : 'COMPOSE/VAULT_UNLOCK'),
			i18n('GLOBAL/CANCEL'),
			{
				label: sendPlaintext && i18n('COMPOSE/OPENPGP_SEND_PLAINTEXT', null, 'Send plaintext'),
				action: sendPlaintext,
				passwordLabel: i18n('COMPOSE/VAULT_PASSWORD'),
				invalid: i18n('COMPOSE/VAULT_INVALID'),
				failure: i18n('COMPOSE/VAULT_FAILURE'),
				validatePassword: async password => {
					if (!await OpenPGPUserStore.unlockVault(password)) {
						return false;
					}
					this.plaintextNotice('');
					this.syncAutomaticOpenPgpPolicy();
					return true;
				}
			}
		]);
	}

	automaticOpenPgpState() {
		const recipients = this.messageRecipients(),
			sender = normalizeEmail(getEmail(this.from())),
			encryptionRecipients = [sender].concat(recipients).validUnique(),
			signingKey = sender ? OpenPGPUserStore.getPrivateKeyFor(sender) : null;

		return {
			recipients: encryptionRecipients,
			signingKey: signingKey,
			ready: !!(recipients.length && signingKey && OpenPGPUserStore.hasPublicKeyForEmails(encryptionRecipients))
		};
	}

	syncAutomaticOpenPgpPolicy() {
		const state = this.automaticOpenPgpState();

		if (state.ready) {
			const signOptions = this.signOptions(),
				encryptOptions = this.encryptOptions();

			if ('OpenPGP' !== signOptions[0]?.[0] || state.signingKey !== signOptions[0][1]) {
				this.signOptions([['OpenPGP', state.signingKey]].concat(signOptions.filter(option => 'OpenPGP' !== option[0])));
			}

			if ('OpenPGP' !== encryptOptions[0]) {
				this.encryptOptions(['OpenPGP'].concat(encryptOptions.filter(option => 'OpenPGP' !== option)));
			}

			this.automaticOpenPgpPolicy = true;
			this.doSign(true);
			this.doEncrypt(true);
		} else if (this.automaticOpenPgpPolicy) {
			const identity = this.currentIdentity();
			this.automaticOpenPgpPolicy = false;
			this.doSign(identity?.pgpSign?.() || SettingsUserStore.pgpSign());
			this.doEncrypt(identity?.pgpEncrypt?.() || SettingsUserStore.pgpEncrypt());
		}
	}

	/**
	 * Checks if signing a message is possible with from email address.
	 * And sets all that can.
	 */
	initSign() {
		let options = [],
			identity = this.currentIdentity(),
			email = getEmail(this.from()),
			key = OpenPGPUserStore.getPrivateKeyFor(email);
		key && options.push(['OpenPGP', key]);
		identity.smimeKeyValid() && identity.smimeCertificateValid() && identity.email === email
			&& options.push(['S/MIME']);
		console.dir({signOptions: options});
		this.signOptions(options);
		this.syncAutomaticOpenPgpPolicy();
	}

	async initEncrypt(discover = true) {
		const recipients = this.messageRecipients(),
			options = [];

		if (recipients.length) {
			if (discover && !OpenPGPUserStore.hasPublicKeyForEmails(recipients)) {
				await OpenPGPUserStore.discoverPublicKeysForEmails(recipients, false, 2000);
			}

			OpenPGPUserStore.hasPublicKeyForEmails(recipients)
			&& options.push('OpenPGP');

			const count = recipients.length,
				identity = this.currentIdentity(),
				from = (identity.smimeKey() && identity.smimeCertificate()) ? identity.email : null;
			count
				&& count === recipients.filter(email =>
					email == from
					|| SMimeUserStore.find(certificate => email == certificate.emailAddress && certificate.smimeencrypt)
				).length
				&& options.push('S/MIME');

				if (!options.includes('OpenPGP') && await MailvelopeUserStore.hasPublicKeyForEmails(recipients)) {
				options.push('Mailvelope');
			} else {
				'mailvelope' === this.viewArea() && this.bodyArea();
//				this.dropMailvelope();
			}
		}

		console.dir({encryptOptions:options});
		this.encryptOptions(options);
		this.syncAutomaticOpenPgpPolicy();
	}

	async getMessageRequestParams(sSaveFolder, draft)
	{
		let Text = this.oEditor.getData().trim(),
			l,
			hasAttachments = 0;

		// Prepare ComposeAttachmentModel attachments
		const attachments = {};
		this.attachments.forEach(item => {
			if (item?.complete() && item?.tempName() && item?.enabled()) {
				++hasAttachments;
				attachments[item.tempName()] = {
					name: item.fileName(),
					inline: item.isInline,
					cId: item.cId,
					location: item.contentLocation,
					type: item.mimeType()
				};
			}
		});
/*
		let sToAddress = this.to();

		if (/".*" <.*,.*>/g.test(sToAddress)) {
			sToAddress = sToAddress.match(/<.*>/g)[0].replace(/[<>]/g, '');
		}
*/
		const
			identity = this.currentIdentity(),
			params = {
				identityID: identity.id(),
				messageFolder: this.draftsFolder(),
				messageUid: this.draftUid(),
				saveFolder: sSaveFolder,
				from: this.from(),
				to: this.to(),
				cc: this.cc(),
				bcc: this.bcc(),
				replyTo: this.replyTo(),
				subject: this.subject(),
				draftInfo: this.aDraftInfo,
				inReplyTo: this.sInReplyTo,
				references: this.sReferences,
				markAsImportant: this.markAsImportant() ? 1 : 0,
				attachments: attachments,
				// Only used at send, not at save:
				dsn: this.requestDsn() ? 1 : 0,
				requireTLS: this.requireTLS() ? 1 : 0,
				readReceiptRequest: this.requestReadReceipt() ? 1 : 0,
				autocrypt: [],
				/**
				 * Basic support for Linked Data (Structured Email)
				 * https://json-ld.org/
				 * https://structured.email/
				 **/
				linkedData: []
			},
			isHtml = this.oEditor.isHtml();
		let
			recipients = draft ? [identity.email] : this.messageRecipients(),
			encryptionRecipients = recipients,
			automaticOpenPgp = false,
			missingOpenPgpRecipients = [],
			signOptions,
			encryptOptions;
		const usePlaintextFallback = notice => {
			if (draft) {
				return;
			}
			automaticOpenPgp = false;
			this.automaticOpenPgpPolicy = false;
			this.signOptions([]);
			this.encryptOptions([]);
			this.doSign(false);
			this.doEncrypt(false);
			this.bodyArea();
			this.plaintextFallbackPending = true;
			this.plaintextNotice(notice || i18n('COMPOSE/OPENPGP_PLAINTEXT_NOTICE'));
		};

		if (!draft) {
			this.plaintextNotice('');
			this.plaintextFallbackPending = false;
		}

		let plaintextFallbackNotice = '';
		if (!draft) {
			const vaultReady = await PgpUserStore.ready();
			if (OpenPGPUserStore.isSupported()) {
				missingOpenPgpRecipients = await OpenPGPUserStore.missingPublishedPublicKeysForEmails(recipients, 2000);
			}
			if (vaultReady && !missingOpenPgpRecipients.length) {
				try {
					encryptionRecipients = this.encryptionRecipients();
					await OpenPGPUserStore.ensureVault();
					await OpenPGPUserStore.discoverPublicKeysForEmails(encryptionRecipients, false, 2000);
					await this.initEncrypt(false);

					const state = this.automaticOpenPgpState();
					if (state.ready) {
						automaticOpenPgp = true;
						recipients = state.recipients;
						encryptionRecipients = recipients;
						signOptions = [['OpenPGP', state.signingKey]];
						encryptOptions = ['OpenPGP'];
						this.doSign(true);
						this.doEncrypt(true);
					}
				} catch (error) {
					plaintextFallbackNotice = i18n('COMPOSE/OPENPGP_PLAINTEXT_VAULT_NOTICE', {
						ERROR: error?.message || OpenPGPUserStore.vaultError() || 'temporarily unavailable'
					});
				}
			}
			if (!automaticOpenPgp && !plaintextFallbackNotice) {
				plaintextFallbackNotice = missingOpenPgpRecipients.length
					? i18n('COMPOSE/OPENPGP_PLAINTEXT_RECIPIENTS_NOTICE', {
						RECIPIENTS: missingOpenPgpRecipients.join(', ')
					})
					: i18n('COMPOSE/OPENPGP_PLAINTEXT_VAULT_NOTICE', {
						ERROR: OpenPGPUserStore.vaultError() || (vaultReady
							? 'The sender encryption key is not ready'
							: 'Preparing the browser encryption vault')
					});
			}
		}
		if (!automaticOpenPgp) {
			// A fresh WKD miss (or unavailable local vault) means one whole plaintext message
			// for all recipients, including mail within the sender's domain.
			if (!draft) {
				usePlaintextFallback(plaintextFallbackNotice);
			}
			signOptions = draft ? ((this.doSign() && this.signOptions()) || []) : [];
			encryptOptions = draft ? ((this.doEncrypt() && this.encryptOptions()) || []) : [];
		}

		if (isHtml) {
			tpl.innerHTML = Text;
			tpl.content.querySelectorAll('img').forEach(img => {
				if (img.dataset.xSrc) {
					img.src = img.dataset.xSrc;
					img.removeAttribute('data-x-src')
				}
			});
			Text = tpl.innerHTML.trim();

			do {
				l = Text.length;
				Text = Text
					// Remove Microsoft Office styling
					.replace(/(<[^>]+[;"'])\s*mso-[a-z-]+\s*:[^;"']+/gi, '$1')
					// Remove hubspot data-hs- attributes
					.replace(/(<[^>]+)\s+data-hs-[a-z-]+=("[^"]+"|'[^']+')/gi, '$1');
			} while (l != Text.length)
			params.html = Text;
			params.plain = htmlToPlain(Text);
		} else {
			params.plain = Text;
		}

		// Browser OpenPGP cannot currently build an encrypted MIME tree with attachments.
		// Keep delivery reliable by warning and sending the original plaintext message.
		if (!draft && automaticOpenPgp && (hasAttachments || !Text.length)) {
			usePlaintextFallback(i18n('COMPOSE/OPENPGP_PLAINTEXT_ATTACHMENT_NOTICE'));
			signOptions = [];
			encryptOptions = [];
		}

		if (draft && this.mailvelope && 'mailvelope' === this.viewArea()) {
			params.encrypted = draft
				? await this.mailvelope.createDraft()
				: await this.mailvelope.encrypt(recipients);
/*
			Object.entries(PgpUserStore.getPublicKeyOfEmails(recipients) || {}).forEach(([k,v]) =>
				params.autocrypt.push({addr:k, keydata:v.replace(/-----(BEGIN|END) PGP PUBLIC KEY BLOCK-----/g).trim()})
			);
*/
		} else if (signOptions.length || encryptOptions.length) try {
			let data = new MimePart;
			data.headers['Content-Type'] = 'text/'+(isHtml?'html':'plain')+'; charset="utf-8"';
			data.headers['Content-Transfer-Encoding'] = 'base64';
			data.body = base64_encode(Text);
			if (isHtml) {
				const alternative = new MimePart, plain = new MimePart;
				alternative.headers['Content-Type'] = 'multipart/alternative';
				plain.headers['Content-Type'] = 'text/plain; charset="utf-8"';
				plain.headers['Content-Transfer-Encoding'] = 'base64';
				plain.body = base64_encode(params.plain);
				// First add plain
				alternative.children.push(plain);
				// Now add HTML
				alternative.children.push(data);
				data = alternative;
			}
			let isSigned = false;
			for (let i = 0; i < signOptions.length; ++i) {
				if ('OpenPGP' == signOptions[i][0]) {
					// Doesn't sign attachments
					let signed = new MimePart;
					signed.headers['Content-Type'] =
						'multipart/signed; micalg="pgp-sha256"; protocol="application/pgp-signature"';
					signed.headers['Content-Transfer-Encoding'] = '7Bit';
					signed.children.push(data);
					let signature = new MimePart;
					signature.headers['Content-Type'] = 'application/pgp-signature; name="signature.asc"';
					signature.headers['Content-Transfer-Encoding'] = '7Bit';
					signature.body = await OpenPGPUserStore.sign(data.toString(), signOptions[i][1], 1);
					signed.children.push(signature);
					isSigned = true;
					params.html = params.plain = '';
					params.signed = signed.toString();
					params.boundary = signed.boundary;
					data = signed;
/*
						Object.entries(PgpUserStore.getPublicKeyOfEmails([getEmail(this.from())]) || {})
						.forEach(([k,v]) => params.publicKey = v);
*/
					break;
				} else if ('S/MIME' == signOptions[i][0]) {
					// TODO: sign in PHP fails
					params.sign = 'S/MIME';
//					params.signCertificate = identity.smimeCertificate();
//					params.signPrivateKey = identity.smimeKey();
//					params.attachCertificate = false;
					if (identity.smimeKeyEncrypted()) {
						const pass = await Passphrases.ask(identity,
							i18n('SMIME/PRIVATE_KEY_OF', {EMAIL: identity.email}),
							'CRYPTO/SIGN'
						);
						if (null != pass) {
							params.signPassphrase = pass.password;
							pass.remember && Passphrases.handle(identity, pass.password);
							isSigned = true;
						}
					}
				}
			}
			if (signOptions.length && !isSigned) {
				throw 'Signing failed';
			}

			if (encryptOptions.length) {
				if (hasAttachments) {
					throw Error(
						'Browser-only OpenPGP encryption cannot send attachments until encrypted attachment MIME support is enabled'
					);
				}
				const autocrypt = async () =>
					Object.entries(await PgpUserStore.getPublicKeyOfEmails(recipients) || {}).forEach(([k,v]) =>
						params.autocrypt.push({
							addr: k,
							keydata: v.replace(/-----(BEGIN|END) PGP PUBLIC KEY BLOCK-----/g, '').trim()
						})
					);
				for (let i = 0; i < encryptOptions.length; ++i) {
					if ('OpenPGP' == encryptOptions[i]) {
						// Doesn't encrypt attachments
						params.encrypted = await OpenPGPUserStore.encrypt(data.toString(), encryptionRecipients);
						params.signed = '';
						await autocrypt();
						break;
					}
					if ('S/MIME' == encryptOptions[i]) {
						params.encryptCertificates = [identity.smimeCertificate()];
						SMimeUserStore.forEach(certificate => {
							certificate.emailAddress != identity.email
							&& recipients.includes(certificate.emailAddress)
							&& params.encryptCertificates.push(certificate.id)
						});
						break;
					}
				// We skip Mailvelope as it has its own window
				}
			}
		} catch (error) {
			if (draft || !automaticOpenPgp) {
				throw error;
			}
			delete params.encrypted;
			delete params.signed;
			delete params.boundary;
			delete params.sign;
			delete params.signPassphrase;
			delete params.encryptCertificates;
			params.autocrypt = [];
			if (isHtml) {
				params.html = Text;
				params.plain = htmlToPlain(Text);
			} else {
				delete params.html;
				params.plain = Text;
			}
			usePlaintextFallback(i18n('COMPOSE/OPENPGP_PLAINTEXT_ENCRYPTION_NOTICE'));
		}

		return params;
	}
}

/**
 * When view is closed and reopened, fill it with previous data.
 * This, for example, happens when opening Contacts view to select recipients
 */
ComposePopupView.inEdit = ko.observable(false);
