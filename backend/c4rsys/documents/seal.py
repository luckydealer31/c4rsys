"""The electronic seal of a signed document (PAdES; decisions П-1, П-7 of 24.12.2026).

The seal proves one thing: the file was not changed after it was sealed. It says nothing more of
who signed than the signing record does, and does not replace a special signature where the law of
a country requires one (§ 18.3.9).

The key is one for the installation and lives in the settings with the other secrets. With a
certificate made here a reader of PDF shows an unknown issuer; a bought one takes its place by the
same two settings. The time in the seal is the clock of the server: a time stamp service is OPEN.
"""

import base64
import hashlib
import io
import os
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from django.conf import settings

FIELD = "c4rsys"
YEARS = 10  # PROPOSAL: the term of a certificate made here.


class NotConfigured(Exception):
    """The server has no key of the seal: the file waits until it is set."""


@dataclass(frozen=True)
class Sealed:
    content: bytes
    certificate: str  # SHA-256 of the certificate


def make_key(password: str) -> bytes:
    """A new key with a certificate of its own, PKCS#12."""
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.hazmat.primitives.serialization import pkcs12
    from cryptography.x509.oid import NameOID

    key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
    name = x509.Name(
        [
            x509.NameAttribute(NameOID.COMMON_NAME, "c4rsys document seal"),
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, "c4rsys"),
        ]
    )
    now = datetime.now(UTC)
    usage = x509.KeyUsage(
        digital_signature=True,
        content_commitment=True,
        key_encipherment=False,
        data_encipherment=False,
        key_agreement=False,
        key_cert_sign=False,
        crl_sign=False,
        encipher_only=False,
        decipher_only=False,
    )
    certificate = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(days=1))
        .not_valid_after(now + timedelta(days=365 * YEARS))
        .add_extension(usage, critical=True)
        .sign(key, hashes.SHA256())
    )
    return pkcs12.serialize_key_and_certificates(
        b"c4rsys", key, certificate, None, serialization.BestAvailableEncryption(password.encode())
    )


def _dev_key() -> tuple[bytes, str]:
    """A development copy makes its own key once and keeps it outside the repository."""
    path = Path(settings.C4R_SEAL_DEV_FILE)
    password = "development-only"  # noqa: S105 - the key is made on this computer
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        writing = path.with_name(f"{path.name}.{secrets.token_hex(4)}")
        writing.write_bytes(make_key(password))
        os.replace(writing, path)
    return path.read_bytes(), password


def _signer() -> Any:
    from pyhanko.sign import signers

    if settings.C4R_SEAL_KEY:
        data, password = base64.b64decode(settings.C4R_SEAL_KEY), settings.C4R_SEAL_PASSWORD
    elif settings.C4R_SEAL_DEV_FILE:
        data, password = _dev_key()
    else:
        raise NotConfigured
    signer = signers.SimpleSigner.load_pkcs12_data(
        data, other_certs=[], passphrase=password.encode()
    )
    if signer is None or signer.signing_cert is None:
        raise ValueError("The key of the seal cannot be opened: check C4R_SEAL_PASSWORD")
    return signer


def seal(pdf: bytes) -> Sealed:
    """The seal covers the whole file and allows no later change of it."""
    from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
    from pyhanko.sign import fields, signers

    signer = _signer()
    metadata = signers.PdfSignatureMetadata(
        field_name=FIELD,
        md_algorithm="sha256",
        subfilter=fields.SigSeedSubFilter.PADES,
        certify=True,
        docmdp_permissions=fields.MDPPerm.NO_CHANGES,
    )
    writer = IncrementalPdfFileWriter(io.BytesIO(pdf))
    result = signers.sign_pdf(writer, metadata, signer=signer)
    certificate = hashlib.sha256(signer.signing_cert.dump()).hexdigest()
    return Sealed(result.getvalue(), certificate)


def append(original: bytes, record: bytes) -> bytes:
    """The pages of `record` after those of an uploaded PDF. The original stays inside byte for
    byte (an incremental update), so its fingerprint can be checked at any time. Raises when the
    file cannot take new pages: it is broken, encrypted or signed electronically by others — new
    pages would spoil their signatures."""
    from pyhanko.pdf_utils import generic as objects
    from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
    from pyhanko.pdf_utils.reader import PdfFileReader

    generic: Any = objects  # the library has no types here
    name = generic.NameObject
    writer: Any = IncrementalPdfFileWriter(io.BytesIO(original))
    if writer.prev.encrypted or writer.prev.embedded_signatures:
        raise ValueError("The file is encrypted or already has a signature")
    source = PdfFileReader(io.BytesIO(record))
    pages = [x.get_object() for x in source.root["/Pages"]["/Kids"]]
    # Imported together: the fonts are shared by the pages. The parent would bring the whole tree.
    bare = generic.ArrayObject(
        generic.DictionaryObject({k: page.raw_get(k) for k in page if k != "/Parent"})
        for page in pages
    )
    bare.container_ref = source.root.get_container_ref()  # tells the writer the source
    tree_ref = writer.root.raw_get("/Pages")
    tree = tree_ref.get_object()
    node = generic.DictionaryObject(
        {name("/Type"): name("/Pages"), name("/Count"): generic.NumberObject(len(pages))}
    )
    node[name("/Parent")] = tree_ref
    node_ref = writer.add_object(node)
    kids = generic.ArrayObject()
    for page in writer.import_object(bare):
        page[name("/Parent")] = node_ref
        # Not to be inherited from the tree of the original.
        page[name("/Rotate")] = generic.NumberObject(0)
        page[name("/CropBox")] = page["/MediaBox"]
        kids.append(writer.add_object(page))
    node[name("/Kids")] = kids
    tree["/Kids"].append(node_ref)
    listed = tree.raw_get("/Kids")
    if isinstance(listed, generic.IndirectObject):
        writer.mark_update(listed)
    tree[name("/Count")] = generic.NumberObject(int(tree["/Count"]) + len(pages))
    writer.mark_update(tree_ref)
    out = io.BytesIO()
    writer.write(out)
    result = out.getvalue()
    if not result.startswith(original):
        raise ValueError("The original file was changed")
    return result


def state_of(content: bytes) -> str:
    """`none` — no seal in the file; `broken` — changed after it was sealed; `whole` — sealed and
    unchanged, by whatever certificate: whose seal it is, the caller tells by its own records."""
    from pyhanko.pdf_utils.reader import PdfFileReader
    from pyhanko.sign.validation import validate_pdf_signature
    from pyhanko.sign.validation.status import SignatureCoverageLevel
    from pyhanko_certvalidator import ValidationContext

    # Every seal states what bytes it covers, and this is never compressed: a file without it is
    # not even read (the public check takes files from anybody).
    if b"/ByteRange" not in content:
        return "none"
    try:
        found = PdfFileReader(io.BytesIO(content)).embedded_signatures
        if not found:
            return "broken"
        last = found[-1]
        # Whether to trust the certificate is not asked here; nothing is fetched from the network.
        context = ValidationContext(trust_roots=[last.signer_cert], allow_fetching=False)
        status = validate_pdf_signature(last, context)
    except Exception:  # a file that cannot even be read: any broken PDF ends here
        return "broken"
    whole = status.intact and status.valid
    return "whole" if whole and status.coverage == SignatureCoverageLevel.ENTIRE_FILE else "broken"
