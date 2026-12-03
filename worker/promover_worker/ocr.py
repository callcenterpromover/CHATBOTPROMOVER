"""OCR local con Tesseract, una página a la vez (equipo de 8 GB sin GPU).

Devuelve el texto solo en memoria: nunca se escribe en disco ni en logs.
"""

from __future__ import annotations

import os
import warnings
from dataclasses import dataclass
from pathlib import Path

import pytesseract
from PIL import Image, ImageFilter, ImageOps, ImageStat

from .config import Config
from .extraccion import Extraccion, extraer

_CLAVES = ("SERVICIO", "EPS", "DOCUMENTO")


def _faltan_claves(ex: Extraccion) -> bool:
    if ex.tipo_documento == "DESCONOCIDO":
        return True
    if ex.tipo_documento == "HISTORIA":
        return False  # la historia no aporta el servicio: no vale releerla
    return any(ex.valor(c) is None for c in _CLAVES)


def _puntaje(ex: Extraccion) -> int:
    return (ex.tipo_documento != "DESCONOCIDO") * 10 + sum(ex.valor(c) is not None for c in _CLAVES) * 3 + len(ex.campos)

# Límites contra archivos maliciosos o absurdos (una imagen "bomba" que se expande a gigabytes,
# un PDF con páginas enormes): se rechazan en vez de agotar la memoria del equipo de la sede.
Image.MAX_IMAGE_PIXELS = 60_000_000
warnings.simplefilter("error", Image.DecompressionBombWarning)
TIEMPO_MAX_OCR = 120  # segundos por llamada a Tesseract
LADO_MAX_PDF_PX = 4000  # lado máximo al convertir una página de PDF en imagen
LADO_MAX_IMAGEN_PX = 4200  # tope al ampliar capturas pequeñas


@dataclass
class Pagina:
    texto: str
    confianza: float  # media 0-100 de las palabras reconocidas
    palabras: int
    nitidez: float

    @property
    def legibilidad(self) -> str:
        # Calibrados con 199 documentos reales etiquetados (calibracion/, ronda 2, 2026-11): con
        # 50/65 ningún documento que una persona lee sin esfuerzo queda como ILEGIBLE (lo que
        # haría pedir el reenvío al paciente). Antes (55/72) eran 7 de 128.
        if self.palabras < 8 or self.confianza < 50:
            return "ILEGIBLE"
        if self.confianza < 65 or self.nitidez < 12:
            return "POSIBLEMENTE_ILEGIBLE"
        return "LEGIBLE"


def _preparar(img: Image.Image) -> Image.Image:
    img = ImageOps.exif_transpose(img).convert("L")
    ancho, alto = img.size
    lado = max(ancho, alto)
    corto = min(ancho, alto)
    if corto < 1400:
        # Capturas de pantalla de un PDF (p. ej. 720 x 1612): la página entera cabe en el ancho del
        # celular y la letra queda de 4-5 px. Se amplía según el lado corto (calibración 2026-11).
        f = min(1800 / corto, LADO_MAX_IMAGEN_PX / lado)
        if f > 1:
            img = img.resize((round(ancho * f), round(alto * f)), Image.LANCZOS)
    elif lado < 1600:  # fotos pequeñas: ampliar mejora la lectura
        f = 1600 / lado
        img = img.resize((round(ancho * f), round(alto * f)), Image.LANCZOS)
    elif lado > 3200:  # fotos enormes: reducir ahorra memoria y tiempo
        f = 3200 / lado
        img = img.resize((round(ancho * f), round(alto * f)), Image.LANCZOS)
    # Sin recorte de extremos: en páginas casi blancas un recorte borra el texto.
    return ImageOps.autocontrast(img)


def _nitidez(img: Image.Image) -> float:
    muestra = img.copy()
    muestra.thumbnail((1000, 1000))
    return ImageStat.Stat(muestra.filter(ImageFilter.FIND_EDGES)).stddev[0]


def _leer(img: Image.Image, cfg: Config, psm: int = 6) -> tuple[str, float, int]:
    datos = pytesseract.image_to_data(
        img, lang="spa", config=f"--psm {psm}",
        output_type=pytesseract.Output.DICT, timeout=TIEMPO_MAX_OCR,
    )
    lineas: dict[tuple, list[str]] = {}
    confianzas: list[float] = []
    for i, palabra in enumerate(datos["text"]):
        conf = float(datos["conf"][i])
        if conf < 0 or not palabra.strip():
            continue
        clave = (datos["block_num"][i], datos["par_num"][i], datos["line_num"][i])
        lineas.setdefault(clave, []).append(palabra)
        confianzas.append(conf)
    texto = "\n".join(" ".join(p) for _, p in sorted(lineas.items()))
    media = sum(confianzas) / len(confianzas) if confianzas else 0.0
    return texto, media, len(confianzas)


def _angulo_osd(img: Image.Image, cfg: Config) -> int | None:
    try:
        osd = pytesseract.image_to_osd(
            img, config="--psm 0", output_type=pytesseract.Output.DICT, timeout=TIEMPO_MAX_OCR
        )
        return int(osd.get("rotate", 0)) % 360
    except Exception:
        return None  # poco texto o imagen ilegible


def leer_imagen(img: Image.Image, cfg: Config) -> Pagina:
    pytesseract.pytesseract.tesseract_cmd = cfg.tesseract_cmd
    # Por variable de entorno y no por argumento: las comillas en rutas fallan en Windows.
    os.environ["TESSDATA_PREFIX"] = str(cfg.tessdata_dir)
    img = _preparar(img)
    nitidez = _nitidez(img)
    mejor = _leer(img, cfg)
    girada = img

    # Si se lee mal, puede estar girada: se prueba la orientación sugerida y luego las demás.
    if mejor[1] < 70 or mejor[2] < 8:
        angulos = [a for a in (_angulo_osd(img, cfg), 180, 90, 270) if a]
        for angulo in dict.fromkeys(angulos):
            # `rotate` de PIL gira en sentido antihorario; Tesseract informa el giro horario necesario.
            candidata = img.rotate(-angulo, expand=True, fillcolor=255)
            candidato = _leer(candidata, cfg)
            if candidato[1] * min(candidato[2], 40) > mejor[1] * min(mejor[2], 40):
                mejor, girada = candidato, candidata
            if mejor[1] >= 80 and mejor[2] >= 8:
                break

    # Fotos de una hoja sobre el escritorio (teclado, otros papeles alrededor): el modo de bloque
    # único revuelve las tablas: no se reconoce el formato o se pierden el servicio y la EPS.
    # Leída por columnas (psm 4) la tabla sale entera. Se queda la lectura que reconoce más
    # (prueba real, 2026-12).
    if mejor[2] >= 8 and _faltan_claves(extraer(mejor[0])):
        columnas = _leer(girada, cfg, psm=4)
        if _puntaje(extraer(columnas[0])) > _puntaje(extraer(mejor[0])):
            mejor = columnas

    return Pagina(texto=mejor[0], confianza=mejor[1], palabras=mejor[2], nitidez=nitidez)


def leer_archivo(ruta: Path, tipo: str, cfg: Config) -> list[Pagina]:
    """Lee una imagen o un PDF. Cada página se procesa y se libera antes de la siguiente."""
    if tipo != "pdf":
        with Image.open(ruta) as img:
            return [leer_imagen(img, cfg)]

    import pypdfium2 as pdfium

    paginas: list[Pagina] = []
    pdf = pdfium.PdfDocument(str(ruta))
    try:
        if len(pdf) > cfg.max_paginas_pdf:
            raise ValueError("pdf_demasiadas_paginas")
        for i in range(len(pdf)):
            pagina = pdf[i]
            texto = pagina.get_textpage().get_text_range().strip()
            if len(texto) >= 80:  # PDF con texto seleccionable: no necesita OCR
                paginas.append(Pagina(texto=texto, confianza=99.0, palabras=len(texto.split()), nitidez=99.0))
            else:
                ancho, alto = pagina.get_size()  # en puntos (1/72 de pulgada)
                escala = min(3.0, LADO_MAX_PDF_PX / max(ancho, alto, 1))  # ~216 ppp, con tope
                imagen = pagina.render(scale=escala).to_pil()
                paginas.append(leer_imagen(imagen, cfg))
                imagen.close()
            pagina.close()
    finally:
        pdf.close()
    return paginas
