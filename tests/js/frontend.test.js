'use strict';

const test = require( 'node:test' );
const assert = require( 'node:assert/strict' );
const fs = require( 'node:fs' );
const path = require( 'node:path' );
const { JSDOM } = require( 'jsdom' );

const ROOT = path.join( __dirname, '..', '..' );
const logicSrc = fs.readFileSync( path.join( ROOT, 'assets/js/conditional-logic.js' ), 'utf8' );
const frontendSrc = fs.readFileSync( path.join( ROOT, 'assets/js/frontend.js' ), 'utf8' );

// Mirrors the markup produced by includes/class-renderer.php.
const FORM = `
<form id="lif-form-7" class="lif-form" method="post" data-lif-form="7">
	<div class="lif-field lif-field--select" data-lif-name="topic">
		<label for="lif-7-1-topic">Topic</label>
		<select id="lif-7-1-topic" name="lif[topic]"><option value="">— Select —</option><option value="sales">Sales</option><option value="support">Support</option></select>
	</div>
	<div class="lif-field lif-field--text lif-field--required" data-lif-name="order" data-lif-conditions='{"enabled":true,"action":"show","match":"all","rules":[{"field":"topic","operator":"is","value":"support"}]}' hidden>
		<label for="lif-7-1-order">Order</label>
		<input id="lif-7-1-order" name="lif[order]" required type="text" value="" disabled>
	</div>
	<fieldset class="lif-field lif-field--checkbox lif-fieldset" data-lif-name="extras">
		<legend>Extras</legend>
		<div class="lif-option"><input type="checkbox" id="lif-7-1-extras-0" name="lif[extras][]" value="a"> <label for="lif-7-1-extras-0">A</label></div>
		<div class="lif-option"><input type="checkbox" id="lif-7-1-extras-1" name="lif[extras][]" value="b"> <label for="lif-7-1-extras-1">B</label></div>
	</fieldset>
	<div class="lif-field lif-field--textarea" data-lif-name="why_b" data-lif-conditions='{"enabled":true,"action":"show","match":"all","rules":[{"field":"extras","operator":"is","value":"b"}]}' hidden>
		<label for="lif-7-1-why_b">Why B?</label>
		<textarea id="lif-7-1-why_b" name="lif[why_b]" disabled></textarea>
	</div>
	<div class="lif-field lif-field--email" data-lif-name="email">
		<label for="lif-7-1-email">Email</label>
		<input id="lif-7-1-email" name="lif[email]" type="email" value="" aria-describedby="lif-7-1-email-desc">
		<p class="lif-description" id="lif-7-1-email-desc">We reply here</p>
	</div>
	<div class="lif-hp" aria-hidden="true"><label for="lif-7-1-hp">Leave this field empty</label><input type="text" id="lif-7-1-hp" name="lif_hp" value="" tabindex="-1" autocomplete="off"></div>
	<input type="hidden" name="lif_form_id" value="7">
	<div class="lif-submit"><button type="submit" class="wp-element-button">Send</button></div>
</form>`;

function setup( fetchImpl, options = {} ) {
	const dom = new JSDOM( `<!doctype html><html><body><main>${ options.html || FORM }</main></body></html>`, {
		runScripts: 'outside-only',
		url: options.url || 'https://example.org/contact/',
	} );
	const { window } = dom;
	window.liformsConfig = { restUrl: 'https://example.org/wp-json/liforms/v1/forms/', i18n: { error: 'Oops' } };
	window.fetch = fetchImpl || ( () => Promise.reject( new Error( 'no fetch' ) ) );
	if ( options.beforeInit ) {
		options.beforeInit( window );
	}
	window.eval( logicSrc );
	window.eval( frontendSrc );
	window.liforms.init(); // jsdom is still "loading" here; init is idempotent.
	return { window, document: window.document, form: window.document.querySelector( 'form' ) };
}

function change( window, el, value ) {
	if ( el.type === 'checkbox' ) {
		el.checked = value;
	} else {
		el.value = value;
	}
	el.dispatchEvent( new window.Event( 'change', { bubbles: true } ) );
}

const flush = () => new Promise( ( resolve ) => setTimeout( resolve, 10 ) );

function jsonResponse( status, body ) {
	return Promise.resolve( { ok: status < 300, status, json: () => Promise.resolve( body ) } );
}

test( 'conditional field toggles visibility and disabled state', () => {
	const { window, document } = setup();
	const wrapper = document.querySelector( '[data-lif-name="order"]' );
	const input = document.getElementById( 'lif-7-1-order' );
	assert.equal( wrapper.hidden, true );
	assert.equal( input.disabled, true );

	change( window, document.getElementById( 'lif-7-1-topic' ), 'support' );
	assert.equal( wrapper.hidden, false );
	assert.equal( input.disabled, false );

	change( window, document.getElementById( 'lif-7-1-topic' ), 'sales' );
	assert.equal( wrapper.hidden, true );
	assert.equal( input.disabled, true, 'Hidden fields are disabled so they are not validated or submitted.' );
} );

test( 'checkbox groups are collected as arrays', () => {
	const { window, document, form } = setup();
	assert.deepEqual( JSON.parse( JSON.stringify( window.liforms.collectValues( form ).extras ) ), [] );
	change( window, document.getElementById( 'lif-7-1-extras-1' ), true );
	assert.deepEqual( JSON.parse( JSON.stringify( window.liforms.collectValues( form ).extras ) ), [ 'b' ] );
	assert.equal( document.querySelector( '[data-lif-name="why_b"]' ).hidden, false );
} );

test( 'successful AJAX submission replaces the form with the message', async () => {
	let request;
	const { window, document, form } = setup( ( url, init ) => {
		request = { url, init };
		return jsonResponse( 200, { success: true, message: 'Thanks', message_html: '<p>Thanks!</p>', hide_form: true, redirect: '' } );
	} );
	form.querySelector( '#lif-7-1-email' ).value = 'a@example.com';
	form.dispatchEvent( new window.Event( 'submit', { bubbles: true, cancelable: true } ) );
	await flush();

	assert.equal( request.url, 'https://example.org/wp-json/liforms/v1/forms/7/submit' );
	assert.equal( request.init.method, 'POST' );
	assert.equal( request.init.body.get( 'lif[email]' ), 'a@example.com' );
	assert.equal( request.init.body.get( 'lif[order]' ), null, 'Disabled hidden field not sent.' );
	assert.equal( document.querySelector( 'form' ), null );
	const message = document.getElementById( 'lif-form-7' );
	assert.equal( message.getAttribute( 'role' ), 'status' );
	assert.equal( message.innerHTML, '<p>Thanks!</p>' );
} );

test( 'success without hiding resets the form and shows a message', async () => {
	const { window, document, form } = setup( () => jsonResponse( 200, { success: true, message: 'Thanks', message_html: '', hide_form: false } ) );
	form.querySelector( '#lif-7-1-email' ).value = 'a@example.com';
	form.dispatchEvent( new window.Event( 'submit', { cancelable: true } ) );
	await flush();
	assert.ok( document.querySelector( 'form' ) );
	assert.equal( form.querySelector( '#lif-7-1-email' ).value, '' );
	assert.equal( form.querySelector( '.lif-message--success' ).textContent, 'Thanks' );
} );

test( 'validation errors are shown accessibly and cleared on resubmit', async () => {
	let calls = 0;
	const { window, document, form } = setup( () => {
		calls++;
		return jsonResponse( 422, {
			success: false,
			message: 'Please correct the errors below.',
			errors: calls === 1 ? { email: 'Please enter a valid email address.', extras: 'Pick one.' } : {},
		} );
	} );
	form.dispatchEvent( new window.Event( 'submit', { cancelable: true } ) );
	await flush();

	const alert = form.querySelector( '.lif-message--error' );
	assert.equal( alert.getAttribute( 'role' ), 'alert' );
	assert.equal( alert.textContent, 'Please correct the errors below.' );

	const email = document.getElementById( 'lif-7-1-email' );
	assert.equal( email.getAttribute( 'aria-invalid' ), 'true' );
	assert.equal( email.getAttribute( 'aria-describedby' ), 'lif-7-1-email-desc lif-7-1-email-error' );
	assert.equal( document.getElementById( 'lif-7-1-email-error' ).textContent, 'Please enter a valid email address.' );
	assert.equal( document.activeElement, email, 'Focus moves to the first invalid field.' );

	const group = document.querySelector( '[data-lif-name="extras"]' );
	assert.equal( group.getAttribute( 'aria-invalid' ), 'true' );
	assert.ok( document.getElementById( 'lif-7-1-extras-error' ) );

	form.dispatchEvent( new window.Event( 'submit', { cancelable: true } ) );
	await flush();
	assert.equal( form.querySelectorAll( '.lif-error' ).length, 0 );
	assert.equal( email.hasAttribute( 'aria-invalid' ), false );
	assert.equal( email.getAttribute( 'aria-describedby' ), 'lif-7-1-email-desc' );
	assert.equal( form.querySelectorAll( '.lif-message' ).length, 1 );
} );

test( 'redirect on success', async () => {
	const { window, form } = setup( () => jsonResponse( 200, { success: true, redirect: 'https://example.org/thanks/' } ) );
	let assigned = null;
	window.liforms.navigate = ( url ) => {
		assigned = url;
	};
	form.dispatchEvent( new window.Event( 'submit', { cancelable: true } ) );
	await flush();
	assert.equal( assigned, 'https://example.org/thanks/' );
	assert.equal( form.querySelector( '.lif-message--error' ), null );
} );

test( 'network failure shows a generic error and re-enables the button', async () => {
	const { window, form } = setup( () => Promise.reject( new Error( 'offline' ) ) );
	form.dispatchEvent( new window.Event( 'submit', { cancelable: true } ) );
	await flush();
	assert.equal( form.querySelector( '.lif-message--error' ).textContent, 'Oops' );
	assert.equal( form.querySelector( 'button' ).disabled, false );
	assert.equal( form.getAttribute( 'aria-busy' ), 'false' );
} );

test( 'without fetch the form submits natively', () => {
	const { window, form } = setup();
	window.fetch = undefined;
	const event = new window.Event( 'submit', { cancelable: true } );
	form.dispatchEvent( event );
	assert.equal( event.defaultPrevented, false );
} );

test( 'logged-in nonce header is sent when present', async () => {
	let headers;
	const { window, form } = setup( ( url, init ) => {
		headers = init.headers;
		return jsonResponse( 200, { success: true, hide_form: true } );
	} );
	window.liformsConfig.nonce = 'abc123';
	form.dispatchEvent( new window.Event( 'submit', { cancelable: true } ) );
	await flush();
	assert.equal( headers[ 'X-WP-Nonce' ], 'abc123' );
} );

/* Analytics events */

function withEvent( form, name ) {
	form.setAttribute( 'data-lif-event', name );
	form.setAttribute( 'data-lif-event-form', 'Contact us' );
}

const submitOk = ( window, form ) => {
	form.dispatchEvent( new window.Event( 'submit', { cancelable: true } ) );
	return flush();
};

test( 'analytics: gtag receives the event with form_id and form_name on success', async () => {
	const { window, form } = setup( () => jsonResponse( 200, { success: true, message: 'Thanks', hide_form: true } ) );
	withEvent( form, 'contact_form_submit' );
	const calls = [];
	window.gtag = ( ...args ) => calls.push( args );
	await submitOk( window, form );
	assert.equal( calls.length, 1 );
	assert.equal( calls[ 0 ][ 0 ], 'event' );
	assert.equal( calls[ 0 ][ 1 ], 'contact_form_submit' );
	assert.equal( calls[ 0 ][ 2 ].form_id, '7' );
	assert.equal( calls[ 0 ][ 2 ].form_name, 'Contact us' );
} );

test( 'analytics: Google Tag Manager dataLayer is used when gtag is absent', async () => {
	const { window, form } = setup( () => jsonResponse( 200, { success: true, message: 'Thanks' } ) );
	withEvent( form, 'generate_lead' );
	window.dataLayer = [];
	await submitOk( window, form );
	assert.equal( window.dataLayer.length, 1 );
	assert.equal( window.dataLayer[ 0 ].event, 'generate_lead' );
	assert.equal( window.dataLayer[ 0 ].form_id, '7' );
} );

test( 'analytics: nothing is sent when the form has no event or the submission fails', async () => {
	const ok = setup( () => jsonResponse( 200, { success: true, message: 'Thanks' } ) );
	const calls = [];
	ok.window.gtag = ( ...args ) => calls.push( args );
	await submitOk( ok.window, ok.form );
	assert.equal( calls.length, 0, 'No event configured.' );

	const bad = setup( () => jsonResponse( 422, { success: false, message: 'Fix', errors: { email: 'Bad' } } ) );
	withEvent( bad.form, 'contact_form_submit' );
	bad.window.gtag = ( ...args ) => calls.push( args );
	await submitOk( bad.window, bad.form );
	assert.equal( calls.length, 0, 'Failed submissions are not counted.' );
} );

test( 'analytics: a redirect waits for the event to be sent', async () => {
	const { window, form } = setup( () => jsonResponse( 200, { success: true, redirect: 'https://example.org/thanks/' } ) );
	withEvent( form, 'contact_form_submit' );
	let callback = null;
	window.gtag = ( type, name, params ) => {
		callback = params.event_callback;
	};
	let assigned = null;
	window.liforms.navigate = ( url ) => {
		assigned = url;
	};
	await submitOk( window, form );
	assert.equal( assigned, null, 'Not yet: GA has not confirmed.' );
	callback();
	assert.equal( assigned, 'https://example.org/thanks/' );
	callback();
	assert.equal( assigned, 'https://example.org/thanks/', 'Navigates only once.' );
} );

test( 'analytics: blocked analytics delays a redirect by at most about a second', async () => {
	const { window, form } = setup( () => jsonResponse( 200, { success: true, redirect: 'https://example.org/thanks/' } ) );
	withEvent( form, 'contact_form_submit' );
	window.gtag = () => {}; // Stub left behind by an ad blocker: never calls back.
	let assigned = null;
	window.liforms.navigate = ( url ) => {
		assigned = url;
	};
	await submitOk( window, form );
	assert.equal( assigned, null );
	await new Promise( ( resolve ) => setTimeout( resolve, 1300 ) );
	assert.equal( assigned, 'https://example.org/thanks/' );
} );

/* REST API blocked for visitors (security plugins, "logged-in users only" snippets, firewalls) */

function blockedSetup( status, body ) {
	const native = [];
	const ctx = setup( () =>
		Promise.resolve( {
			ok: false,
			status,
			json: () => ( body === undefined ? Promise.reject( new SyntaxError( 'Not JSON' ) ) : Promise.resolve( body ) ),
		} )
	);
	ctx.window.liforms.submitNatively = ( form ) => native.push( form );
	return { ...ctx, native };
}

test( 'blocked REST request falls back to a normal submit', async () => {
	const { window, form, native } = blockedSetup( 401, { code: 'rest_not_logged_in', message: 'You are not currently logged in.', data: { status: 401 } } );
	withEvent( form, 'contact_form_submit' );
	const calls = [];
	window.gtag = ( ...args ) => calls.push( args );
	await submitOk( window, form );
	assert.deepEqual( native, [ form ], 'Submitted the ordinary way.' );
	assert.equal( form.querySelector( '.lif-message' ), null, 'The REST error is not shown.' );
	assert.equal( form.getAttribute( 'aria-busy' ), 'true', 'Stays busy while the page submits.' );
	assert.equal( calls.length, 0, 'No analytics event yet: the submission has not been processed.' );
} );

test( 'a firewall page (not JSON) also falls back', async () => {
	const { window, form, native } = blockedSetup( 403 );
	await submitOk( window, form );
	assert.equal( native.length, 1 );
} );

test( 'the plugin\'s own errors are shown, not retried', async () => {
	const missing = blockedSetup( 404, { code: 'liforms_form_not_found', message: 'Form not found.', data: { status: 404 } } );
	await submitOk( missing.window, missing.form );
	assert.equal( missing.native.length, 0 );
	assert.equal( missing.form.querySelector( '.lif-message--error' ).textContent, 'Form not found.' );

	const limited = blockedSetup( 403, { success: false, message: 'Too many submissions.', errors: {} } );
	await submitOk( limited.window, limited.form );
	assert.equal( limited.native.length, 0 );
	assert.equal( limited.form.querySelector( '.lif-message--error' ).textContent, 'Too many submissions.' );

	const server = blockedSetup( 500 );
	await submitOk( server.window, server.form );
	assert.equal( server.native.length, 0, 'A server error may have happened after processing, so never resubmit.' );
	assert.equal( server.form.querySelector( '.lif-message--error' ).textContent, 'Oops' );
} );

test( 'analytics: the event is sent on the page shown after a normal submit', () => {
	const calls = [];
	const { window, document } = setup( null, {
		url: 'https://example.org/contact/?lif_sent=7&lif_msg=abc&utm_source=x#lif-form-7',
		html: '<div id="lif-form-7" class="lif-message lif-message--success" role="status" data-lif-sent data-lif-form="7" data-lif-event="contact_form_submit" data-lif-event-form="Contact us"><p>Thanks!</p></div>',
		beforeInit: ( w ) => {
			w.gtag = ( ...args ) => calls.push( args );
		},
	} );
	assert.equal( calls.length, 1 );
	assert.equal( calls[ 0 ][ 1 ], 'contact_form_submit' );
	assert.equal( calls[ 0 ][ 2 ].form_id, '7' );
	assert.equal( calls[ 0 ][ 2 ].form_name, 'Contact us' );
	assert.equal( window.location.href, 'https://example.org/contact/?utm_source=x#lif-form-7', 'A reload does not count it again.' );
	window.liforms.init( document );
	assert.equal( calls.length, 1, 'Sent once.' );
} );

test( 'pickFiles keeps allowed files and says why others were refused', () => {
	const { window, document } = setup();
	const input = document.createElement( 'input' );
	input.type = 'file';
	input.multiple = true;
	input.setAttribute( 'accept', '.pdf,.png' );
	input.setAttribute( 'data-lif-max-files', '3' );
	input.setAttribute( 'data-lif-max-size', '1' );
	const file = ( name, size = 10, lastModified = 1 ) => new window.File( [ 'x'.repeat( size ) ], name, { lastModified } );

	const a = file( 'a.pdf' );
	const result = window.liforms.pickFiles( input, [ a ], [ file( 'b.PNG' ), file( 'evil.zip' ), file( 'huge.pdf', 2 * 1024 * 1024 ), file( 'a.pdf' ) ] );
	assert.deepEqual( [ ...result.files ].map( ( f ) => f.name ), [ 'a.pdf', 'b.PNG' ], 'Kept the earlier file, added b, skipped the duplicate a.pdf.' );
	assert.deepEqual( [ ...result.problems ], [ "evil.zip isn't an allowed file type.", 'huge.pdf is larger than 1 MB.' ] );

	const full = window.liforms.pickFiles( input, [ file( '1.pdf', 1, 1 ), file( '2.pdf', 1, 2 ) ], [ file( '3.pdf', 1, 3 ), file( '4.pdf', 1, 4 ), file( '5.pdf', 1, 5 ) ] );
	assert.deepEqual( [ ...full.files ].map( ( f ) => f.name ), [ '1.pdf', '2.pdf', '3.pdf' ] );
	assert.deepEqual( [ ...full.problems ], [ 'You can upload up to 3 files.' ], 'Said once.' );

	input.multiple = false;
	const single = window.liforms.pickFiles( input, [ file( 'old.pdf' ) ], [ file( 'new.pdf', 5, 9 ) ] );
	assert.deepEqual( [ ...single.files ].map( ( f ) => f.name ), [ 'new.pdf' ], 'A single-file field replaces its file.' );
} );

test( 'file inputs become a "Select files to upload" button that opens the picker', () => {
	const html = `<form class="lif-form" id="lif-form-7" data-lif-form="7">
		<div class="lif-field lif-field--file" data-lif-name="docs">
			<label class="lif-label" for="lif-7-1-docs">Documents</label>
			<input class="lif-input lif-input--file" type="file" id="lif-7-1-docs" name="lif[docs][]" multiple accept=".pdf" aria-describedby="lif-7-1-docs-desc">
			<p class="lif-description" id="lif-7-1-docs-desc">Up to 3 files.</p>
		</div>
		<div class="lif-field lif-field--file" data-lif-name="photo">
			<label class="lif-label" for="lif-7-1-photo">Photo</label>
			<input class="lif-input lif-input--file" type="file" id="lif-7-1-photo" name="lif[photo]" accept=".png">
		</div>
		<div class="lif-submit"><button type="submit">Send</button></div>
	</form>`;
	const { window, document } = setup( null, {
		html,
		beforeInit: ( w ) => {
			// jsdom has no DataTransfer; a stand-in is enough to set up the drop area.
			w.DataTransfer = function () {
				this.items = { add() {} };
			};
		},
	} );
	const input = document.getElementById( 'lif-7-1-docs' );
	const button = document.getElementById( 'lif-7-1-docs-select' );
	assert.ok( button, 'button added' );
	assert.equal( button.type, 'button' );
	assert.equal( button.textContent, 'Select files to upload' );
	assert.equal( document.getElementById( 'lif-7-1-photo-select' ).textContent, 'Select file to upload' );
	assert.match( button.className, /wp-element-button/ );
	assert.equal( button.getAttribute( 'aria-labelledby' ), 'lif-7-1-docs-label lif-7-1-docs-select' );
	assert.equal( document.getElementById( 'lif-7-1-docs-label' ).textContent, 'Documents' );
	assert.equal( button.getAttribute( 'aria-describedby' ), 'lif-7-1-docs-desc' );
	assert.equal( input.getAttribute( 'tabindex' ), '-1', 'Keyboard users tab to the button instead.' );
	assert.ok( input.classList.contains( 'lif-input--hidden' ) );
	assert.equal( input.getAttribute( 'aria-hidden' ), 'true', 'Screen readers meet the button, not a second control.' );
	assert.equal( input.closest( '.lif-dropzone' ), button.closest( '.lif-dropzone' ) );

	let opened = 0;
	input.click = () => opened++;
	button.click();
	assert.equal( opened, 1, 'Clicking the button opens the file picker.' );

	input.dispatchEvent( new window.Event( 'invalid' ) );
	assert.equal( document.activeElement, button, 'A required field left empty sends focus to the button.' );
} );
