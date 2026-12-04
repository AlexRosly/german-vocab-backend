#!/usr/bin/env python3
"""Verify restored image files without executing any archived code (Python 3.8+)."""
import hashlib
import json
import pathlib
import re
import sys


class ImageVerificationError(ValueError):
    """Only fixed, non-private reason codes may be shown by the CLI."""


def verify(root, rows):
    root = pathlib.Path(root)
    if not root.is_dir() or not isinstance(rows, list) or len(rows) > 50000:
        raise ImageVerificationError('invalid_image_references')
    resolved_root = root.resolve()
    files = {}
    for candidate in root.rglob('*.webp'):
        if candidate.parts[-3:-1] == ('storage', 'word-images'):
            files.setdefault(candidate.name, []).append(candidate)
    for row in rows:
        if not isinstance(row, dict):
            raise ImageVerificationError('invalid_image_reference')
        key, size, digest = row.get('key'), row.get('bytes'), row.get('sha256')
        if (not isinstance(key, str) or not re.fullmatch(r'[a-f0-9-]{36}\.webp', key)
                or not isinstance(digest, str) or not re.fullmatch(r'[a-f0-9]{64}', digest)
                or type(size) is not int or not 0 < size <= 98304):
            raise ImageVerificationError('invalid_image_reference')
        found = files.get(key, [])
        if not found:
            raise ImageVerificationError('image_file_missing')
        if len(found) != 1:
            raise ImageVerificationError('image_file_ambiguous')
        candidate = found[0]
        if candidate.is_symlink() or not candidate.is_file():
            raise ImageVerificationError('invalid_stored_image')
        # relative_to predates Python 3.8; is_relative_to requires Python 3.9.
        try:
            candidate.resolve().relative_to(resolved_root)
        except ValueError:
            raise ImageVerificationError('invalid_stored_image') from None
        if candidate.stat().st_size != size:
            raise ImageVerificationError('image_size_mismatch')
        if hashlib.sha256(candidate.read_bytes()).hexdigest() != digest:
            raise ImageVerificationError('image_checksum_mismatch')
    return {'imageFilesVerified': len(rows)}


if __name__ == '__main__':
    try:
        if len(sys.argv) != 2:
            raise ImageVerificationError('invalid_image_arguments')
        print(json.dumps(verify(sys.argv[1], json.load(sys.stdin))))
    except Exception as error:
        if isinstance(error, ImageVerificationError):
            reason = str(error)
        elif isinstance(error, json.JSONDecodeError):
            reason = 'invalid_image_references'
        elif isinstance(error, OSError):
            reason = 'image_files_unreadable'
        else:
            reason = 'image_verifier_error'
        print('Image restoration verification failed: ' + reason, file=sys.stderr)
        sys.exit(1)
