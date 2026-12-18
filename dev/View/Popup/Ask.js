import { i18n } from 'Common/Translator';
import { isFunction } from 'Common/Utils';
import { addObservablesTo } from 'External/ko';
import { AbstractViewPopup } from 'Knoin/AbstractViews';

export class AskPopupView extends AbstractViewPopup {
	constructor() {
		super('Ask');

		addObservablesTo(this, {
			askDesc: '',
			busy: false,
			passwordError: '',
			passwordLabel: '',
			alternative: '',
			yesButton: '',
			noButton: '',
			username: '',
			askUsername: false,
			passphrase: '',
			askPass: false,
			remember: true,
			askRemeber: false
		});

		this.fYesAction = null;
		this.fNoAction = null;

		this.focusOnShow = true;
	}

	async yesClick() {
		if (this.busy()) {
			return;
		}
		if (this.options.validatePassword) {
			this.busy(true);
			this.passwordError('');
			try {
				if (!await this.options.validatePassword(this.passphrase())) {
					this.passwordError(this.options.invalid);
				}
			} catch {
				this.passwordError(this.options.failure);
			} finally {
				this.busy(false);
				this.passphrase('');
			}
			if (this.passwordError()) {
				this.querySelector('input[type=password]').focus();
				return;
			}
		}
		this.close();

		isFunction(this.fYesAction) && this.fYesAction(this);
	}

	alternativeClick() {
		if (!this.busy()) {
			this.passphrase('');
			this.close();
			this.options.action();
		}
	}

	noClick() {
		if (this.busy()) {
			return;
		}
		this.passphrase('');
		this.close();

		isFunction(this.fNoAction) && this.fNoAction(this);
	}

	/**
	 * @param {string} sAskDesc
	 * @param {Function=} fYesFunc
	 * @param {Function=} fNoFunc
	 * @param {boolean=} focusOnShow = true
	 * @returns {void}
	 */
	onShow(sAskDesc, fYesFunc = null, fNoFunc = null, focusOnShow = true,
		ask = 0, btnText = '', noBtnText = '', options = {}) {
		this.options = options;
		this.passwordLabel(options.passwordLabel || i18n('GLOBAL/PASSWORD'));
		this.passwordError('');
		this.alternative(options.label || '');
		this.askDesc(sAskDesc || '');
		this.askUsername(ask & 2);
		this.askPass(ask & 1);
		this.askRemeber(ask & 4);
		this.username('');
		this.passphrase('');
		this.remember(true);
		this.yesButton(i18n(btnText || 'GLOBAL/YES'));
		this.noButton(i18n(noBtnText || (ask ? 'GLOBAL/CANCEL' : 'GLOBAL/NO')));
		this.fYesAction = fYesFunc;
		this.fNoAction = fNoFunc;
		this.focusOnShow = true === focusOnShow
			? (ask ? 'input[type="'+(ask&2?'text':'password')+'"]' : '.buttonYes')
			: (focusOnShow || '');
	}

	afterShow() {
		this.focusOnShow && this.querySelector(this.focusOnShow).focus();
	}

	afterHide() {
		this.options = {};
		this.fYesAction = this.fNoAction = null;
	}

	onClose() {
		this.noClick();
		return false;
	}

	onBuild() {
//		shortcuts.add('tab', 'shift', 'Ask', () => {
		shortcuts.add('tab,arrowright,arrowleft', '', 'Ask', () => {
			if (this.alternative()) {
				return;
			}
			let yes = this.querySelector('.buttonYes'),
				no = this.querySelector('.buttonNo');
			if (yes.matches(':focus')) {
				no.focus();
				return false;
			} else if (no.matches(':focus')) {
				yes.focus();
				return false;
			}
		});
	}
}
