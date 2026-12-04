/**
 * Launch Interactive Forms front end: live conditional logic and AJAX submission.
 * Forms work without this script (plain POST + server-side conditional logic).
 */
( function () {
	'use strict';

	var config = window.liformsConfig || {};
	var logic = window.liformsConditional;

	function fieldName( inputName ) {
		var match = /^lif\[([a-z0-9_]+)\]/.exec( inputName || '' );
		return match ? match[ 1 ] : null;
	}

	/** Collect current values keyed by field name (ignores visibility). */
	function collectValues( form ) {
		var values = {};
		Array.prototype.forEach.call( form.elements, function ( el ) {
			var name = fieldName( el.name );
			if ( ! name ) {
				return;
			}
			var multi = /\[\]$/.test( el.name );
			if ( multi && ! Array.isArray( values[ name ] ) ) {
				values[ name ] = [];
			}
			var value;
			if ( el.type === 'checkbox' || el.type === 'radio' ) {
				if ( ! el.checked ) {
					if ( ! multi && values[ name ] === undefined ) {
						values[ name ] = '';
					}
					return;
				}
				value = el.value;
			} else if ( el.type === 'file' ) {
				var names = Array.prototype.map.call( el.files || [], function ( f ) {
					return f.name;
				} );
				values[ name ] = multi ? names : names[ 0 ] || '';
				return;
			} else if ( el.tagName === 'SELECT' && el.multiple ) {
				value = Array.prototype.filter
					.call( el.options, function ( o ) {
						return o.selected;
					} )
					.map( function ( o ) {
						return o.value;
					} );
				values[ name ] = value;
				return;
			} else {
				value = el.value;
			}
			if ( multi ) {
				values[ name ].push( value );
			} else {
				values[ name ] = value;
			}
		} );
		return values;
	}

	function fieldWrappers( form ) {
		return Array.prototype.slice.call( form.querySelectorAll( '[data-lif-name]' ) );
	}

	/** Show/hide fields; hidden fields are disabled so they are neither validated nor sent. */
	function applyConditions( form ) {
		if ( ! logic ) {
			return;
		}
		var wrappers = fieldWrappers( form );
		var defs = wrappers.map( function ( wrapper ) {
			var conditions = null;
			try {
				conditions = JSON.parse( wrapper.getAttribute( 'data-lif-conditions' ) || 'null' );
			} catch ( e ) {}
			return { name: wrapper.getAttribute( 'data-lif-name' ), conditions: conditions };
		} );
		var visible = logic.visibility( defs, collectValues( form ) );
		wrappers.forEach( function ( wrapper ) {
			var show = visible[ wrapper.getAttribute( 'data-lif-name' ) ] !== false;
			wrapper.hidden = ! show;
			if ( wrapper.tagName === 'FIELDSET' ) {
				wrapper.disabled = ! show;
			}
			Array.prototype.forEach.call(
				wrapper.querySelectorAll( 'input, select, textarea' ),
				function ( el ) {
					el.disabled = ! show;
				}
			);
		} );
	}

	function clearErrors( form ) {
		Array.prototype.forEach.call( form.querySelectorAll( '.lif-error, .lif-message' ), function ( el ) {
			el.parentNode.removeChild( el );
		} );
		Array.prototype.forEach.call( form.querySelectorAll( '[aria-invalid]' ), function ( el ) {
			el.removeAttribute( 'aria-invalid' );
			var describedBy = ( el.getAttribute( 'aria-describedby' ) || '' )
				.split( ' ' )
				.filter( function ( id ) {
					return id && ! /-error$/.test( id );
				} )
				.join( ' ' );
			if ( describedBy ) {
				el.setAttribute( 'aria-describedby', describedBy );
			} else {
				el.removeAttribute( 'aria-describedby' );
			}
		} );
		Array.prototype.forEach.call( form.querySelectorAll( '.lif-field--error' ), function ( el ) {
			el.classList.remove( 'lif-field--error' );
		} );
	}

	function showMessage( form, text, type, isHtml ) {
		var box = document.createElement( 'div' );
		box.className = 'lif-message lif-message--' + type;
		box.setAttribute( 'role', type === 'error' ? 'alert' : 'status' );
		box.setAttribute( 'tabindex', '-1' );
		if ( isHtml ) {
			box.innerHTML = text; // Server-sanitised (wp_kses_post) success message.
		} else {
			box.textContent = text;
		}
		form.insertBefore( box, form.firstChild );
		return box;
	}

	function showFieldErrors( form, errors ) {
		var first = null;
		Object.keys( errors ).forEach( function ( name ) {
			var wrapper = form.querySelector( '[data-lif-name="' + name + '"]' );
			if ( ! wrapper ) {
				return;
			}
			wrapper.classList.add( 'lif-field--error' );
			// A captcha's only control is its hidden token box, which can't take focus.
			var control = wrapper.classList.contains( 'lif-field--captcha' ) ? null : wrapper.querySelector( 'input, select, textarea' );
			var isGroup = wrapper.tagName === 'FIELDSET';
			// Option inputs are "<prefix>-<name>-<index>"; the group's base id drops the index.
			var base = control && control.id ? ( isGroup ? control.id.replace( /-\d+$/, '' ) : control.id ) : form.id + '-' + name;
			var id = base + '-error';
			var p = document.createElement( 'p' );
			p.className = 'lif-error';
			p.id = id;
			p.textContent = errors[ name ];
			wrapper.appendChild( p );
			var target = isGroup ? wrapper : control;
			if ( target ) {
				target.setAttribute( 'aria-invalid', 'true' );
				var describedBy = target.getAttribute( 'aria-describedby' );
				target.setAttribute( 'aria-describedby', ( describedBy ? describedBy + ' ' : '' ) + id );
			}
			if ( ! first ) {
				first = control;
			}
		} );
		return first;
	}

	function resetCaptcha( form ) {
		if ( window.turnstile && form.querySelector( '.cf-turnstile' ) ) {
			try {
				window.turnstile.reset( form.querySelector( '.cf-turnstile' ) );
			} catch ( e ) {}
		}
		if ( window.grecaptcha && form.querySelector( '.g-recaptcha' ) && window.grecaptcha.reset ) {
			try {
				window.grecaptcha.reset();
			} catch ( e ) {}
		}
	}

	/** reCAPTCHA v3: fetch a fresh token right before sending. */
	function withRecaptchaV3( form ) {
		var input = form.querySelector( '.lif-recaptcha-v3' );
		if ( ! input || ! window.grecaptcha || ! window.grecaptcha.execute ) {
			return Promise.resolve();
		}
		return new Promise( function ( resolve ) {
			window.grecaptcha.ready( function () {
				window.grecaptcha
					.execute( input.getAttribute( 'data-sitekey' ), { action: input.getAttribute( 'data-action' ) } )
					.then( function ( token ) {
						input.value = token;
						resolve();
					}, resolve );
			} );
		} );
	}

	function setBusy( form, busy ) {
		var button = form.querySelector( '[type="submit"]' );
		form.setAttribute( 'aria-busy', busy ? 'true' : 'false' );
		if ( button ) {
			button.disabled = busy;
		}
	}

	/**
	 * Send the form's analytics event, if it has one, to gtag.js or Google Tag Manager.
	 * Calls `done` once the event is sent (or after a short wait), so a redirect doesn't
	 * cut it off.
	 */
	function track( form, done ) {
		var finished = false;
		var finish = function () {
			if ( ! finished ) {
				finished = true;
				done();
			}
		};
		var name = form.getAttribute( 'data-lif-event' );
		var params = {
			form_id: form.getAttribute( 'data-lif-form' ),
			form_name: form.getAttribute( 'data-lif-event-form' ) || '',
		};
		var sent = false;
		try {
			if ( name && typeof window.gtag === 'function' ) {
				window.gtag( 'event', name, Object.assign( {}, params, { event_callback: finish, event_timeout: 1000 } ) );
				sent = true;
			} else if ( name && window.dataLayer && typeof window.dataLayer.push === 'function' ) {
				window.dataLayer.push( Object.assign( { event: name }, params, { eventCallback: finish, eventTimeout: 1000 } ) );
				sent = true;
			}
		} catch ( e ) {
			sent = false;
		}
		if ( sent ) {
			window.setTimeout( finish, 1200 ); // Blocked or slow analytics never hold the visitor up for long.
		} else {
			finish();
		}
	}

	var BLOCKED = {};

	/**
	 * Whether a REST response was refused before it reached the plugin. The plugin's own
	 * replies always say whether the submission succeeded, and its errors use `liforms_` codes.
	 */
	function blocked( status, data ) {
		if ( [ 401, 403, 404, 405 ].indexOf( status ) === -1 ) {
			return false;
		}
		if ( data && typeof data === 'object' && ( typeof data.success === 'boolean' || /^liforms_/.test( String( data.code || '' ) ) ) ) {
			return false;
		}
		return true;
	}

	/**
	 * After a no-JavaScript-style submission, the page reloads with ?lif_sent=ID and the success
	 * message carries the form's analytics event: send it, then tidy the address so a reload
	 * doesn't count the submission again.
	 */
	function trackSent( root ) {
		var sent = ( root || document ).querySelector( '.lif-message[data-lif-sent][data-lif-event]' );
		if ( ! sent ) {
			return;
		}
		sent.removeAttribute( 'data-lif-sent' );
		track( sent, function () {} );
		try {
			var url = new window.URL( window.location.href );
			url.searchParams.delete( 'lif_sent' );
			url.searchParams.delete( 'lif_msg' );
			window.history.replaceState( window.history.state, '', url.toString() );
		} catch ( e ) {}
	}

	function submit( form, event ) {
		if ( ! window.fetch || ! window.FormData || ! config.restUrl ) {
			return; // Fall back to a normal POST.
		}
		event.preventDefault();
		if ( form.getAttribute( 'aria-busy' ) === 'true' ) {
			return;
		}
		clearErrors( form );
		setBusy( form, true );

		withRecaptchaV3( form )
			.then( function () {
				var headers = {};
				if ( config.nonce ) {
					headers[ 'X-WP-Nonce' ] = config.nonce;
				}
				return window.fetch( config.restUrl + form.getAttribute( 'data-lif-form' ) + '/submit', {
					method: 'POST',
					body: new window.FormData( form ),
					credentials: 'same-origin',
					headers: headers,
				} );
			} )
			.then( function ( response ) {
				return response
					.json()
					.catch( function () {
						return null;
					} )
					.then( function ( data ) {
						return blocked( response.status, data ) ? BLOCKED : data || { success: false, message: config.i18n && config.i18n.error };
					} );
			} )
			.then( function ( data ) {
				if ( data === BLOCKED ) {
					// The site, a security plugin or a firewall refused the REST request before it
					// reached the plugin (e.g. "REST API for logged-in users only"). The form works
					// without JavaScript, so send it the ordinary way. The captcha token is unused.
					window.liforms.submitNatively( form );
					return;
				}
				setBusy( form, false );
				if ( data && data.success ) {
					// Automated delivery tests (see the plugin's Monitor class) aren't real enquiries.
					var report = data.monitor ? function ( form, done ) {
						done();
					} : track;
					if ( data.redirect ) {
						report( form, function () {
							window.liforms.navigate( data.redirect );
						} );
						return;
					}
					report( form, function () {} );
					form.dispatchEvent( new window.CustomEvent( 'liforms:success', { bubbles: true, detail: data } ) );
					if ( data.hide_form ) {
						var box = document.createElement( 'div' );
						box.id = form.id;
						box.className = 'lif-message lif-message--success';
						box.setAttribute( 'role', 'status' );
						box.setAttribute( 'tabindex', '-1' );
						box.innerHTML = data.message_html || '';
						form.parentNode.replaceChild( box, form );
						box.focus();
					} else {
						form.reset();
						applyConditions( form );
						resetCaptcha( form );
						showMessage( form, data.message_html || data.message, 'success', !! data.message_html ).focus();
					}
					return;
				}
				resetCaptcha( form );
				var message = ( data && data.message ) || ( config.i18n && config.i18n.error ) || 'Error';
				var box2 = showMessage( form, message, 'error', false );
				var first = showFieldErrors( form, ( data && data.errors ) || {} );
				( first || box2 ).focus();
				form.dispatchEvent( new window.CustomEvent( 'liforms:error', { bubbles: true, detail: data } ) );
			} )
			.catch( function () {
				setBusy( form, false );
				resetCaptcha( form );
				showMessage( form, ( config.i18n && config.i18n.error ) || 'Error', 'error', false ).focus();
			} );
	}

	/* ---------------- file uploads: drop area and list of chosen files */

	function text( key, fallback ) {
		return ( config.i18n && config.i18n[ key ] ) || fallback;
	}

	function format( template ) {
		var args = Array.prototype.slice.call( arguments, 1 );
		var i = 0;
		return String( template ).replace( /%(\d\$)?[sd]/g, function ( m, pos ) {
			return String( pos ? args[ parseInt( pos, 10 ) - 1 ] : args[ i++ ] );
		} );
	}

	function canSetFiles() {
		try {
			return typeof window.DataTransfer === 'function' && !! new window.DataTransfer().items;
		} catch ( e ) {
			return false;
		}
	}

	/** Which of `incoming` to keep, given what's already chosen and the input's limits. */
	function pickFiles( input, current, incoming ) {
		var multiple = input.multiple;
		var max = multiple ? parseInt( input.getAttribute( 'data-lif-max-files' ), 10 ) || 20 : 1;
		var maxMb = parseFloat( input.getAttribute( 'data-lif-max-size' ) ) || 0;
		var accept = ( input.getAttribute( 'accept' ) || '' )
			.split( ',' )
			.map( function ( a ) {
				return a.trim().toLowerCase();
			} )
			.filter( Boolean );
		var kept = multiple ? current.slice() : [];
		var problems = [];
		incoming.forEach( function ( file ) {
			var ext = ( /\.[^.]+$/.exec( file.name.toLowerCase() ) || [ '' ] )[ 0 ];
			if ( accept.length && accept.indexOf( ext ) === -1 ) {
				problems.push( format( text( 'notAllowed', '%s isn\'t an allowed file type.' ), file.name ) );
				return;
			}
			if ( maxMb && file.size > maxMb * 1024 * 1024 ) {
				problems.push( format( text( 'tooBig', '%1$s is larger than %2$s MB.' ), file.name, maxMb ) );
				return;
			}
			var duplicate = kept.some( function ( k ) {
				return k.name === file.name && k.size === file.size && k.lastModified === file.lastModified;
			} );
			if ( duplicate ) {
				return;
			}
			if ( ! multiple ) {
				kept = [ file ];
				return;
			}
			if ( kept.length >= max ) {
				if ( problems.indexOf( format( text( 'tooMany', 'You can upload up to %d files.' ), max ) ) === -1 ) {
					problems.push( format( text( 'tooMany', 'You can upload up to %d files.' ), max ) );
				}
				return;
			}
			kept.push( file );
		} );
		return { files: kept, problems: problems };
	}

	function sizeLabel( bytes ) {
		return bytes >= 1048576 ? ( bytes / 1048576 ).toFixed( 1 ) + ' MB' : Math.max( 1, Math.round( bytes / 1024 ) ) + ' KB';
	}

	function enhanceFileInput( input ) {
		if ( input.__lifDrop ) {
			return;
		}
		input.__lifDrop = true;
		var zone = document.createElement( 'div' );
		zone.className = 'lif-dropzone';
		input.parentNode.insertBefore( zone, input );
		zone.appendChild( input );

		// A button in place of the browser's file input, which stays (hidden) to be submitted.
		// It's announced with the field's label: "Documents, Select files to upload".
		var button = document.createElement( 'button' );
		button.type = 'button';
		button.id = input.id + '-select';
		button.className = 'wp-element-button lif-dropzone__button';
		button.textContent = input.multiple ? text( 'selectFiles', 'Select files to upload' ) : text( 'selectFile', 'Select file to upload' );
		var label = input.form.querySelector( 'label[for="' + input.id + '"]' );
		if ( label ) {
			label.id = label.id || input.id + '-label';
			button.setAttribute( 'aria-labelledby', label.id + ' ' + button.id );
		}
		if ( input.getAttribute( 'aria-describedby' ) ) {
			button.setAttribute( 'aria-describedby', input.getAttribute( 'aria-describedby' ) );
		}
		button.addEventListener( 'click', function () {
			input.click();
		} );
		input.classList.add( 'lif-input--hidden' );
		input.setAttribute( 'tabindex', '-1' );
		input.setAttribute( 'aria-hidden', 'true' ); // The button stands in for it.
		input.addEventListener( 'invalid', function () {
			button.focus(); // A required field left empty: take the visitor to the button.
		} );
		zone.insertBefore( button, input );

		var hint = document.createElement( 'p' );
		hint.className = 'lif-dropzone__hint';
		hint.textContent = input.multiple ? text( 'dropFiles', 'Or drag files here.' ) : text( 'dropFile', 'Or drag a file here.' );
		zone.appendChild( hint );
		var list = document.createElement( 'ul' );
		list.className = 'lif-files';
		zone.appendChild( list );
		var status = document.createElement( 'p' );
		status.className = 'lif-dropzone__status';
		status.setAttribute( 'role', 'status' );
		zone.appendChild( status );

		var chosen = [];
		var ours = false;

		function setFiles( files ) {
			var transfer = new window.DataTransfer();
			files.forEach( function ( f ) {
				transfer.items.add( f );
			} );
			ours = true;
			input.files = transfer.files;
			chosen = files.slice();
			render();
			input.dispatchEvent( new window.Event( 'change', { bubbles: true } ) );
			ours = false;
		}

		function add( incoming ) {
			var result = pickFiles( input, chosen, incoming );
			status.textContent = result.problems.join( ' ' );
			setFiles( result.files );
		}

		function render() {
			list.textContent = '';
			chosen.forEach( function ( file, index ) {
				var item = document.createElement( 'li' );
				item.className = 'lif-file';
				var name = document.createElement( 'span' );
				name.className = 'lif-file__name';
				name.textContent = file.name;
				var size = document.createElement( 'span' );
				size.className = 'lif-file__size';
				size.textContent = ' (' + sizeLabel( file.size ) + ') ';
				var remove = document.createElement( 'button' );
				remove.type = 'button';
				remove.className = 'lif-file__remove';
				remove.textContent = '×';
				remove.setAttribute( 'aria-label', format( text( 'remove', 'Remove %s' ), file.name ) );
				remove.addEventListener( 'click', function () {
					status.textContent = '';
					setFiles(
						chosen.filter( function ( f, i ) {
							return i !== index;
						} )
					);
					button.focus();
				} );
				item.appendChild( name );
				item.appendChild( size );
				item.appendChild( remove );
				list.appendChild( item );
			} );
		}

		// Files picked with the browser's own button: check them, and for a field that takes
		// several files, add them to the ones already chosen rather than replacing them.
		input.addEventListener( 'change', function () {
			if ( ours ) {
				return;
			}
			var picked = Array.prototype.slice.call( input.files || [] );
			add( picked );
		} );

		[ 'dragenter', 'dragover' ].forEach( function ( type ) {
			zone.addEventListener( type, function ( event ) {
				if ( event.dataTransfer && Array.prototype.indexOf.call( event.dataTransfer.types || [], 'Files' ) !== -1 ) {
					event.preventDefault();
					event.dataTransfer.dropEffect = input.disabled ? 'none' : 'copy';
					zone.classList.add( 'is-dragover' );
				}
			} );
		} );
		zone.addEventListener( 'dragleave', function ( event ) {
			if ( ! zone.contains( event.relatedTarget ) ) {
				zone.classList.remove( 'is-dragover' );
			}
		} );
		zone.addEventListener( 'drop', function ( event ) {
			zone.classList.remove( 'is-dragover' );
			if ( ! event.dataTransfer || ! event.dataTransfer.files || input.disabled ) {
				return;
			}
			event.preventDefault();
			add( Array.prototype.slice.call( event.dataTransfer.files ) );
		} );

		// After a successful submission the form is reset: empty the list too.
		input.form.addEventListener( 'reset', function () {
			window.setTimeout( function () {
				chosen = [];
				status.textContent = '';
				render();
			}, 0 );
		} );
	}

	function init( root ) {
		trackSent( root );
		Array.prototype.forEach.call( ( root || document ).querySelectorAll( 'form.lif-form' ), function ( form ) {
			if ( form.__liforms ) {
				return;
			}
			form.__liforms = true;
			if ( canSetFiles() ) {
				Array.prototype.forEach.call( form.querySelectorAll( 'input[type=file]' ), enhanceFileInput );
			}
			applyConditions( form );
			form.addEventListener( 'input', function () {
				applyConditions( form );
			} );
			form.addEventListener( 'change', function () {
				applyConditions( form );
			} );
			form.addEventListener( 'submit', function ( event ) {
				submit( form, event );
			} );
		} );
	}

	window.liforms = window.liforms || {};
	window.liforms.init = init;
	window.liforms.applyConditions = applyConditions;
	window.liforms.collectValues = collectValues;
	window.liforms.pickFiles = pickFiles;
	window.liforms.navigate = function ( url ) {
		window.location.assign( url );
	};
	window.liforms.submitNatively = function ( form ) {
		window.HTMLFormElement.prototype.submit.call( form ); // Skips the submit event, so no loop.
	};

	if ( document.readyState === 'loading' ) {
		document.addEventListener( 'DOMContentLoaded', function () {
			init();
		} );
	} else {
		init();
	}
} )();
