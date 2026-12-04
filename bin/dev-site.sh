#!/usr/bin/env bash
# Build a local WordPress site for trying the plugin in a browser (SQLite, no MySQL needed).
#
#   bin/dev-site.sh [folder]            default folder: .dev-site (git-ignored)
#   php -S localhost:8890 -t .dev-site  then open http://localhost:8890/?dev_login=index.php
#
# Uses the WordPress copy that `composer install-wp-tests` downloads into .wp-tests/. The plugin
# is linked, not copied, so edits show up straight away. ?dev_login=<admin path> logs in as admin
# (only from localhost), and outgoing email is written to wp-content/mail.log instead of sent.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SITE="${1:-$ROOT/.dev-site}"
WP="$ROOT/.wp-tests/wordpress"

if [ ! -f "$WP/wp-settings.php" ]; then
	echo "WordPress not found in .wp-tests/wordpress: run 'composer install-wp-tests' first." >&2
	exit 1
fi
if [ -e "$SITE/wp-config.php" ]; then
	echo "$SITE already has a site. Delete the folder to start again." >&2
	exit 1
fi

mkdir -p "$SITE"
rsync -a --exclude '/wp-content/uploads/' "$WP/" "$SITE/"
mkdir -p "$SITE/wp-content/database" "$SITE/wp-content/mu-plugins" "$SITE/wp-content/uploads"
ln -sfn "$ROOT" "$SITE/wp-content/plugins/launch-interactive-forms"

cat > "$SITE/wp-config.php" <<'PHP'
<?php
define( 'DB_NAME', 'site' ); define( 'DB_USER', '' ); define( 'DB_PASSWORD', '' ); define( 'DB_HOST', '' );
define( 'DB_CHARSET', 'utf8' ); define( 'DB_COLLATE', '' );
define( 'DB_DIR', __DIR__ . '/wp-content/database/' ); define( 'DB_FILE', 'site.sqlite' );
$table_prefix = 'wp_';
define( 'WP_DEBUG', true ); define( 'WP_DEBUG_LOG', true ); define( 'WP_DEBUG_DISPLAY', false );
define( 'WP_HOME', 'http://localhost:8890' ); define( 'WP_SITEURL', 'http://localhost:8890' );
define( 'AUTOMATIC_UPDATER_DISABLED', true ); define( 'WP_AUTO_UPDATE_CORE', false );
if ( ! defined( 'ABSPATH' ) ) define( 'ABSPATH', __DIR__ . '/' );
require_once ABSPATH . 'wp-settings.php';
PHP

cat > "$SITE/wp-content/mu-plugins/dev-tools.php" <<'PHP'
<?php
// Local development only: log in as admin from localhost, and keep email in a log file.
add_action( 'init', function () {
	if ( isset( $_GET['dev_login'] ) && in_array( $_SERVER['REMOTE_ADDR'] ?? '', array( '127.0.0.1', '::1' ), true ) ) {
		$user = get_user_by( 'login', 'admin' );
		wp_set_current_user( $user->ID );
		wp_set_auth_cookie( $user->ID, true );
		wp_safe_redirect( admin_url( sanitize_text_field( wp_unslash( $_GET['dev_login'] ) ) ) );
		exit;
	}
} );
add_filter( 'pre_wp_mail', function ( $r, $atts ) {
	file_put_contents( WP_CONTENT_DIR . '/mail.log', print_r( $atts, true ) . "\n----\n", FILE_APPEND );
	return true;
}, 10, 2 );
PHP

php -r '
	define( "WP_INSTALLING", true );
	$_SERVER["HTTP_HOST"] = "localhost:8890";
	require $argv[1] . "/wp-load.php";
	require_once ABSPATH . "wp-admin/includes/upgrade.php";
	wp_install( "Launch Interactive Forms Dev", "admin", "admin@example.test", false, "", wp_generate_password( 24 ) );
	require_once ABSPATH . "wp-admin/includes/plugin.php";
	activate_plugin( "launch-interactive-forms/launch-interactive-forms.php" );
	update_option( "permalink_structure", "" );
	echo "WordPress installed.\n";
' "$SITE"

# A sample form and page, created through the plugin so its own defaults apply.
php -r '
	$_SERVER["HTTP_HOST"] = "localhost:8890";
	require $argv[1] . "/wp-load.php";
	$config = array(
		"fields" => array(
			array( "type" => "text", "name" => "name", "label" => "Name", "required" => true, "width" => "half" ),
			array( "type" => "email", "name" => "email", "label" => "Email", "required" => true, "width" => "half" ),
			array( "type" => "file", "name" => "documents", "label" => "Documents", "allowed_types" => "pdf, png, jpg, txt", "max_size" => 2, "multiple" => true, "max_files" => 3 ),
			array( "type" => "file", "name" => "photo", "label" => "Photo", "allowed_types" => "png, jpg" ),
			array( "type" => "textarea", "name" => "message", "label" => "Message" ),
		),
		"notifications" => array( array( "to" => "{admin_email}", "attach_files" => true ) ),
	);
	$form = wp_insert_post( array( "post_type" => LaunchInteractiveForms\Forms::POST_TYPE, "post_status" => "publish", "post_title" => "Sample form" ) );
	update_post_meta( $form, LaunchInteractiveForms\Forms::META_KEY, wp_slash( wp_json_encode( LaunchInteractiveForms\Form_Config::sanitize( $config ) ) ) );
	$page = wp_insert_post( array( "post_type" => "page", "post_status" => "publish", "post_title" => "Sample form", "post_content" => "[liforms id=\"" . $form . "\"]" ) );
	echo "Sample form on http://localhost:8890/?page_id=" . $page . "\n";
' "$SITE"

echo "Done. Start it with: php -S localhost:8890 -t \"$SITE\""
