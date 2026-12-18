'use strict';

self.addEventListener('message', event => self.client = event.source);

const fn = event => {
	self.client?.postMessage(
		JSON.stringify({
			data: event.notification.data,
			action: event.type
		})
	);
};

self.onnotificationclose = fn;
self.onnotificationclick = fn;

const params = new URL(self.location.href).searchParams,
	libs = new URL(params.get('shell-worker'), self.location.href),
	css = new URL(params.get('css'), self.location.href),
	theme = params.get('theme'),
	icons = 'apple' === params.get('icons') ? 'apple' : 'android',
	prefix = 'snappymail:' + self.registration.scope + ':',
	cacheName = prefix + self.location.search,
	assets = [
		libs.href,
		libs.href.replace('/libs.', '/app.'),
		css.href,
		new URL('fonts/inter-latin-wght-normal.woff2', css).href,
		new URL('fonts/snappymail.' + icons + '.woff2', css).href
	],
	isStatic = url => {
		const path = url.href.slice(self.registration.scope.length).split('?')[0];
		return url.href.startsWith(self.registration.scope + 'snappymail/v/')
			&& (/^snappymail\/v\/[\w.-]+\/themes\/(BoomPay|MotherboardRepairCanada)\/images\/logo\.svg$/.test(path)
				|| /^snappymail\/v\/[\w.-]+\/static\/(?:js\/(?:min\/)?[\w.-]+\.js|css\/(?:fonts\/)?[\w.-]+\.(?:css|woff2))$/
					.test(path))
			&& (!url.search || /^\?v=[0-9a-f]+$/.test(url.search));
	},
	store = async (cache, url) => {
		const response = await fetch(url, {credentials: 'omit', redirect: 'error'});
		if (response.ok && /javascript|css|font|octet-stream|woff|svg/i.test(response.headers.get('Content-Type'))) {
			await cache.put(url, response.clone()).catch(() => null);
		}
		return response;
	};

if (['BoomPay', 'MotherboardRepairCanada'].includes(theme)) {
	assets.push(new URL('../../themes/' + theme + '/images/logo.svg', css).href);
}

self.addEventListener('install', event => event.waitUntil((async () => {
	const cache = await caches.open(cacheName);
	await Promise.all(assets.filter(url => isStatic(new URL(url))).map(url => store(cache, url)));
	await self.skipWaiting();
})()));

self.addEventListener('activate', event => event.waitUntil((async () => {
	const keys = await caches.keys();
	await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== cacheName).map(key => caches.delete(key)));
	await self.clients.claim();
})()));

self.addEventListener('fetch', event => {
	const request = event.request;
	if ('GET' === request.method && isStatic(new URL(request.url))) {
		event.respondWith(caches.open(cacheName)
			.then(async cache => await cache.match(request.url) || store(cache, request.url))
			.catch(() => fetch(request)));
	}
});
