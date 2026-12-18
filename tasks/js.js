/* RainLoop Webmail (c) RainLoop Team | Licensed under MIT */
const gulp = require('gulp');
const fs = require('fs');
const path = require('path');

const concat = require('gulp-concat'),
	gap = require('gulp-append-prepend'),
	rename = require('gulp-rename'),
	replace = require('gulp-replace'),
	terser = require('gulp-terser'),
	eol = require('gulp-eol'),
	eslint = require('gulp-eslint'),
	cache = require('gulp-cached'),
	expect = require('gulp-expect-file'),
	size = require('gulp-size');

const { config } = require('./config');
const { del } = require('./common');

const { rollupJS } = require('./rollup');

// Keep the public minified bundle available while its next version is generated.
const jsClean = () => del([
	config.paths.staticJS + '*.js',
	config.paths.staticJS + '*.map'
]);
const jsStagePath = config.paths.staticMinJS + '.next/';
const jsStageClean = () => del(jsStagePath);

const prepend = () => gap.prependText(config.head.agpl + '\n');

// boot
const jsBoot = () => {
	return gulp
		.src('dev/boot.js')
		.pipe(gulp.dest(config.paths.staticJS));
};

// ServiceWorker
const jsServiceWorker = () => {
	return gulp
		.src('dev/serviceworker.js')
		.pipe(gulp.dest(config.paths.staticJS));
};

// OpenPGP
const jsOpenPGP = () => {
	return gulp
		.src('vendors/openpgp-6/dist/openpgp.js')
		.pipe(gulp.dest(config.paths.staticJS));
};

// libs
const concatenate = ({src, name}) => {
	return gulp
		.src(src)
		.pipe(expect.real({ errorOnFailure: true }, src))
		.pipe(concat(name, { separator: '\n\n' }))
		.pipe(eol('\n', true))
		.pipe(replace(/sourceMappingURL=[a-z0-9.\-_]{1,20}\.map/gi, ''))
		.pipe(gulp.dest(config.paths.staticJS));
};

const jsLibs = () => concatenate(config.paths.js.libs);
const jsEditor = () => concatenate(config.paths.js.editor);

// sieve
const jsSieve = async () =>
	(await rollupJS(config.paths.js.sieve.name))
//		.pipe(sourcemaps.write('.'))
		.pipe(prepend())
		.pipe(eol('\n', true))
		.pipe(gulp.dest(config.paths.staticJS));

// app
const jsApp = async () =>
	(await rollupJS(config.paths.js.app.name))
//		.pipe(sourcemaps.write('.'))
		.pipe(prepend())
		.pipe(eol('\n', true))
		.pipe(gulp.dest(config.paths.staticJS));

const jsAdmin = async () =>
	(await rollupJS(config.paths.js.admin.name))
//		.pipe(sourcemaps.write('.'))
		.pipe(prepend())
		.pipe(eol('\n', true))
		.pipe(gulp.dest(config.paths.staticJS));

const jsMin = () =>
	gulp
		.src(config.paths.staticJS + '*.js')
		.pipe(
			size({
				showFiles: true,
				showTotal: false
			})
		)
		.pipe(replace(/"snappymail\/v\/([^/]+)\/static\/js\/"/g, '"snappymail/v/$1/static/js/min/"'))
		.pipe(rename({ suffix: '.min' }))
		.pipe(
			terser({
				output: {
					comments: false
				},
				keep_classnames: true, // Required for AbstractModel and AbstractCollectionModel
				compress:{
					ecma: 6,
					drop_console: true
/*
					,hoist_props: false
					,keep_fargs: false
					,toplevel: true
					,unsafe_arrows: true // Issue with knockoutjs
					,unsafe_methods: true
					,unsafe_proto: true
*/
				}
//				,mangle: {reserved:['SendMessage']}
			})
		)
		.pipe(eol('\n', true))
		.pipe(
			size({
				showFiles: true,
				showTotal: false
			})
		)
		.pipe(gulp.dest(jsStagePath));

const jsPublish = async () => {
	const files = await fs.promises.readdir(jsStagePath);
	files.sort((left, right) => ('boot.min.js' === left) - ('boot.min.js' === right));
	for (const file of files) {
		await fs.promises.rename(
			path.join(jsStagePath, file),
			path.join(config.paths.staticMinJS, file)
		);
	}
	await fs.promises.rmdir(jsStagePath);
};

const jsLint = () =>
	gulp
		.src(config.paths.globjs)
		.pipe(cache('eslint'))
		.pipe(eslint())
		.pipe(eslint.format())
		.pipe(eslint.failAfterError());

exports.jsLint = jsLint;
exports.js = gulp.series(
	jsClean,
	jsStageClean,
	jsLint,
	gulp.parallel(jsBoot, jsServiceWorker, jsOpenPGP, jsLibs, jsEditor, jsSieve, jsApp, jsAdmin),
	jsMin,
	jsPublish
);
