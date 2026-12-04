<?php
/**
 * File fields that take several files.
 *
 * @covers \LaunchInteractiveForms\Processor
 * @covers \LaunchInteractiveForms\Uploads
 * @covers \LaunchInteractiveForms\Submissions
 * @covers \LaunchInteractiveForms\Notifications
 * @covers \LaunchInteractiveForms\Renderer
 * @covers \LaunchInteractiveForms\Form_Config
 */

use LaunchInteractiveForms\Form_Config;
use LaunchInteractiveForms\Submissions;
use LaunchInteractiveForms\Uploads;

class MultipleFilesTest extends LF_TestCase {

	private function docs_form( array $field = array(), array $extra = array() ) {
		return $this->make_form(
			array(
				$this->field( 'text', 'name' ),
				$this->field( 'file', 'docs', array_merge( array( 'allowed_types' => 'pdf, png', 'multiple' => true, 'max_files' => 3, 'label' => 'Documents' ), $field ) ),
			),
			array_merge( array( 'notifications' => array( array( 'to' => 'hr@example.com', 'attach_files' => true ) ) ), $extra )
		);
	}

	private function submit( $form, array $files, array $values = array( 'name' => 'Ann' ) ) {
		return liforms()->processor->process( $form, array( 'lif' => $values ), $files, array( 'page_url' => 'https://example.org/' ) );
	}

	private function pdf( $name ) {
		return $this->fake_upload( $name, $this->pdf_bytes() );
	}

	private function stored_files() {
		return array_values(
			array_filter(
				(array) glob( $this->private_dir . '/*' ),
				static function ( $f ) {
					return (bool) preg_match( '/[a-f0-9]{32}$/', $f );
				}
			)
		);
	}

	public function test_settings_are_sanitised() {
		$field = static function ( array $raw ) {
			return Form_Config::sanitize( array( 'fields' => array( array_merge( array( 'type' => 'file', 'name' => 'f' ), $raw ) ) ) )['fields'][0];
		};
		$this->assertFalse( $field( array() )['multiple'] );
		$this->assertSame( 5, $field( array() )['max_files'] );
		$this->assertSame( 20, $field( array( 'multiple' => '1', 'max_files' => 500 ) )['max_files'], 'Capped at PHP\'s default max_file_uploads.' );
		$this->assertSame( 2, $field( array( 'multiple' => '1', 'max_files' => -3 ) )['max_files'] );
	}

	public function test_several_files_are_stored_listed_and_emailed() {
		$form   = $this->docs_form();
		$result = $this->submit( $form, array( 'docs' => array( $this->pdf( 'cv.pdf' ), $this->fake_upload( 'photo.png', $this->png_bytes() ), $this->pdf( 'cv.pdf' ) ) ) );
		$this->assertTrue( $result->success, implode( ' ', $result->errors ) );

		$entry = wp_list_filter( $result->entries, array( 'name' => 'docs' ) );
		$entry = reset( $entry );
		$this->assertCount( 3, Uploads::records( $entry['value'] ) );
		$this->assertSame( array( 'cv.pdf', 'photo.png', 'cv.pdf' ), wp_list_pluck( $entry['value'], 'name' ) );
		$this->assertCount( 3, $this->stored_files() );

		$mail = tests_retrieve_phpmailer_instance()->get_sent();
		$this->assertStringContainsString( 'Documents: cv.pdf, photo.png, cv.pdf', $mail->body );
		preg_match_all( '/filename=([^\s;]+)/', $mail->body, $names );
		$this->assertSame( array( 'cv.pdf', 'photo.png', 'cv-1.pdf' ), $names[1], 'Three attachments; the second cv.pdf is renamed so both are kept.' );

		// The submission screen links each file, and each one downloads.
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );
		$post = get_post( $result->submission_id );
		ob_start();
		liforms()->submissions->render_data_box( $post );
		$html = ob_get_clean();
		$this->assertSame( 3, substr_count( $html, 'action=liforms_download' ) );
		foreach ( $entry['value'] as $record ) {
			$download = liforms()->submissions->resolve_download( $post->ID, $record['file'] );
			$this->assertIsArray( $download );
			$this->assertSame( $record['name'], $download['name'] );
		}

		// Deleting the submission deletes every file.
		wp_delete_post( $post->ID, true );
		$this->assertSame( array(), $this->stored_files() );
	}

	public function test_too_many_files_are_refused_and_nothing_is_stored() {
		$result = $this->submit( $this->docs_form(), array( 'docs' => array( $this->pdf( 'a.pdf' ), $this->pdf( 'b.pdf' ), $this->pdf( 'c.pdf' ), $this->pdf( 'd.pdf' ) ) ) );
		$this->assertFalse( $result->success );
		$this->assertSame( 'You can upload up to 3 files.', $result->errors['docs'] );
		$this->assertSame( array(), $this->stored_files() );
	}

	public function test_one_bad_file_names_itself_and_nothing_is_stored() {
		$php    = '<?php echo 1; ?>';
		$result = $this->submit( $this->docs_form(), array( 'docs' => array( $this->pdf( 'a.pdf' ), $this->fake_upload( 'evil.pdf', $php ) ) ) );
		$this->assertFalse( $result->success );
		$this->assertStringStartsWith( 'evil.pdf: ', $result->errors['docs'] );
		$this->assertSame( array(), $this->stored_files() );
	}

	public function test_a_single_file_field_takes_one_file() {
		$form   = $this->docs_form( array( 'multiple' => false ) );
		$result = $this->submit( $form, array( 'docs' => array( $this->pdf( 'a.pdf' ), $this->pdf( 'b.pdf' ) ) ) );
		$this->assertSame( 'Please choose one file.', $result->errors['docs'] );

		liforms()->processor->reset();
		$ok    = $this->submit( $form, array( 'docs' => $this->pdf( 'a.pdf' ) ) );
		$entry = wp_list_filter( $ok->entries, array( 'name' => 'docs' ) );
		$this->assertSame( 'a.pdf', reset( $entry )['value']['name'], 'Single-file fields keep storing one record, as before.' );
	}

	public function test_required_multiple_field_needs_at_least_one_file() {
		$result = $this->submit( $this->docs_form( array( 'required' => true ) ), array( 'docs' => array( array( 'name' => '', 'type' => '', 'tmp_name' => '', 'error' => UPLOAD_ERR_NO_FILE, 'size' => 0 ) ) ) );
		$this->assertSame( 'This field is required.', $result->errors['docs'] );
	}

	public function test_the_input_takes_several_files() {
		$x     = new DOMXPath( $this->dom_of( liforms()->renderer->render( $this->docs_form() ) ) );
		$input = $x->query( '//input[@type="file"]' )->item( 0 );
		$this->assertSame( 'lif[docs][]', $input->getAttribute( 'name' ) );
		$this->assertTrue( $input->hasAttribute( 'multiple' ) );
		$this->assertSame( '3', $input->getAttribute( 'data-lif-max-files' ) );
		$this->assertSame( '5', $input->getAttribute( 'data-lif-max-size' ) );
		$this->assertStringContainsString( 'Up to 3 files. Allowed: pdf, png. Max 5 MB each.', $x->query( '//p[@class="lif-description"]' )->item( 0 )->textContent );

		$single = new DOMXPath( $this->dom_of( liforms()->renderer->render( $this->docs_form( array( 'multiple' => false ) ) ) ) );
		$this->assertSame( 'lif[docs]', $single->query( '//input[@type="file"]' )->item( 0 )->getAttribute( 'name' ) );
		$this->assertFalse( $single->query( '//input[@type="file"]' )->item( 0 )->hasAttribute( 'multiple' ) );
	}

	public function test_submissions_from_before_keep_working() {
		// A submission stored by an older version: one file record, not a list.
		$form   = $this->docs_form( array( 'multiple' => false ) );
		$result = $this->submit( $form, array( 'docs' => $this->pdf( 'old.pdf' ) ) );
		$record = get_post_meta( $result->submission_id, Submissions::META_ENTRIES, true );
		$this->assertStringContainsString( '"name":"old.pdf"', $record );
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );
		$entry = wp_list_filter( $result->entries, array( 'name' => 'docs' ) );
		$this->assertIsArray( liforms()->submissions->resolve_download( $result->submission_id, reset( $entry )['value']['file'] ) );
	}

	private function dom_of( $html ) {
		$dom = new DOMDocument();
		libxml_use_internal_errors( true );
		$dom->loadHTML( '<?xml encoding="utf-8"?>' . $html );
		libxml_clear_errors();
		return $dom;
	}
}
