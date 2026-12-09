"""Extracción de campos a partir del texto OCR.

Reglas (documento 06): nunca inventar un campo; si algo no se lee con claridad se
devuelve con confianza BAJA o no se devuelve. El texto completo no sale de este módulo:
solo los campos mínimos.

Los patrones se calibraron con documentos reales etiquetados (calibracion/, ronda 1): formatos
de direccionamiento de Salud Total (Virrey Solís), OPS de SOS, órdenes de Comfandi, Viva 1A,
IPSMedic y FIDEM, planes de tratamiento y tarjetas de control de citas de PROMOVER.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date

MESES = {
    "ENERO": 1, "FEBRERO": 2, "MARZO": 3, "ABRIL": 4, "MAYO": 5, "JUNIO": 6, "JULIO": 7,
    "AGOSTO": 8, "SEPTIEMBRE": 9, "SETIEMBRE": 9, "OCTUBRE": 10, "NOVIEMBRE": 11, "DICIEMBRE": 12,
}
# Abreviaturas que imprimen los sistemas (Virrey Solís: «03 Nov 2026», sellos: «27 JUL 2026»).
MESES_CORTOS = {
    "ENE": 1, "FEB": 2, "MAR": 3, "ABR": 4, "APR": 4, "MAY": 5, "JUN": 6, "JUL": 7, "AGO": 8,
    "AUG": 8, "SEP": 9, "SET": 9, "OCT": 10, "NOV": 11, "DIC": 12, "DEC": 12,
}
_MES_CORTO = "|".join(MESES_CORTOS)

# Una fecha "candidata": puede traer caracteres dudosos (?, letras por dígitos) que no se corrigen.
_FECHA = (
    r"(\d{4}\s?[-/]\s?\d{1,2}\s?[-/]\s?\d{1,2}"
    r"|[\dOo?lI]{1,2}\s?[/\-.]\s?[\dOo?lI]{1,2}\s?[/\-.]\s?\d{2,4}"
    r"|\d{1,2}\s+DE\s+[A-Z]+\s+(?:DE\s+|DEL\s+)?\d{4}"
    rf"|\d{{1,2}}\s+(?:{_MES_CORTO})[A-Z]*\.?\s+\d{{4}})"
)


def normalizar(texto: str) -> str:
    """Mayúsculas, sin tildes, espacios simples. Conserva los saltos de línea."""
    sin_tildes = "".join(
        c for c in unicodedata.normalize("NFD", texto) if unicodedata.category(c) != "Mn"
    )
    lineas = [re.sub(r"[ \t]+", " ", linea).strip() for linea in sin_tildes.upper().splitlines()]
    return "\n".join(linea for linea in lineas if linea)


def interpretar_fecha(crudo: str) -> date | None:
    """Convierte un texto de fecha. Devuelve None si es ambigua o inválida (no adivina)."""
    t = re.sub(r"\s+", " ", crudo.strip().upper())
    try:
        if m := re.fullmatch(r"(\d{4}) ?[-/] ?(\d{1,2}) ?[-/] ?(\d{1,2})", t):
            return date(int(m[1]), int(m[2]), int(m[3]))
        if m := re.fullmatch(r"(\d{1,2}) ?[/\-.] ?(\d{1,2}) ?[/\-.] ?(\d{4})", t):
            return date(int(m[3]), int(m[2]), int(m[1]))  # formato colombiano: día/mes/año
        if m := re.fullmatch(r"(\d{1,2}) DE ([A-Z]+) (?:DE |DEL )?(\d{4})", t):
            mes = MESES.get(m[2])
            return date(int(m[3]), mes, int(m[1])) if mes else None
        if m := re.fullmatch(r"(\d{1,2}) ([A-Z]{3})[A-Z]*\.? (\d{4})", t):
            mes = MESES_CORTOS.get(m[2])
            return date(int(m[3]), mes, int(m[1])) if mes else None
    except ValueError:
        return None
    return None


@dataclass
class Campo:
    campo: str
    valor: str
    confianza: str  # ALTA | MEDIA | BAJA


@dataclass
class Extraccion:
    tipo_documento: str = "DESCONOCIDO"
    campos: list[Campo] = field(default_factory=list)
    pagina_actual: int | None = None
    pagina_total: int | None = None
    fecha_vencimiento: date | None = None
    fecha_vencimiento_texto: str | None = None
    emitida_por_promover: bool = False
    direccionamiento_con_valor: bool | None = None  # Salud Total: None = campo no encontrado
    especialidad_en_historia: str | None = None

    def valor(self, campo: str) -> str | None:
        return next((c.valor for c in self.campos if c.campo == campo), None)


# Orden de evaluación: del formato más característico al más genérico. Las historias suelen
# contener órdenes y las órdenes suelen mencionar «autorización», por eso cada tipo exige
# marcas propias de su formato.
_TIPOS = [
    ("PLAN", r"PLAN DE TRATAMIENTO|PROGRAMA DE TRATAMIENTO|PLAN TERAPEUTICO|CONTROL DE CITAS"
             r"|MEDIOS FISICOS|SENOR PACIENTE|DE SU COMPROMISO|NO\.? SESIONES"),
    # La OPS de SOS trae un campo «Historia clínica»; sus marcas propias van antes.
    ("AUTORIZACION", r"SERVICIOS AUTORIZADOS|NUMERO AUTORIZACION|AUTORIZACION DE SERVICIOS"),
    ("ORDEN", r"ORDEN MEDICA:? ?N?\.? ?\d{5,}"),
    # Encabezados propios de la historia: pesan más que las órdenes y remisiones que la historia
    # menciona en su plan («se genera direccionamiento», «orden médica»).
    ("HISTORIA", r"HISTORIA CLINICA|EPICRISIS|MOTIVO DE CONSULTA|ENFERMEDAD ACTUAL|ANALISIS Y PLAN"
                 r"|REVISION POR SISTEMAS|APARTES TOMADOS|COPIA DE LA HISTORIA"),
    # El direccionamiento de Salud Total se maneja como ORDEN (decisión de PROMOVER, 2026-11).
    ("ORDEN", r"DIRECCIONAMIENTO|DIRECCIONADO|CONSULTAS PARAMEDICAS"),
    ("AUTORIZACION", r"AUTORIZACION DE SERVICIOS|SERVICIOS AUTORIZADOS|NUMERO AUTORIZACION"
                     r"|ENTIDAD RESPONSABLE (?:DEL? )?PAGO"),
    ("ORDEN", r"SOLICITUDES EXTERNAS|SOLICITUD MEDICA|NUMERO DE ORDEN|ORDEN MEDICA|FORMULA MEDICA"
              r"|PRESTACION DENOMINACION|PENDIENTES AUTORIZACION|SERVICIOS A CARGO DE LA EPS"
              # Órdenes de clínicas (p. ej. Nuestra Señora de los Remedios): firma «Médico que ordena».
              r"|MEDICO QUE ORDENA|CONSECUTIVO:? ?OR-? ?\d"),
    ("HISTORIA", r"HISTORIA CLINICA|EPICRISIS|ANAMNESIS|ENFERMEDAD ACTUAL|EVOLUCION MEDICA"
                 r"|MOTIVO DE CONSULTA|REVISION POR SISTEMAS|EXAMEN FISICO|ANTECEDENTES"
                 r"|IMPRESION DIAGNOSTICA|ANALISIS Y PLAN"),
    ("ORDEN", r"ORDEN (?:DE SERVICIO|MEDICA)|ORDENES MEDICAS|SOLICITUD DE SERVICIOS|REMISION|SE SOLICITA"),
]


def tipo_documento(texto_norm: str) -> str:
    for tipo, patron in _TIPOS:
        if re.search(patron, texto_norm):
            return tipo
    return "DESCONOCIDO"


_ESPECIALIDADES_HISTORIA = [
    ("ORTOPEDIA", r"ORTOPEDIA|UPI OSTEOMUSCULAR"),
    ("FISIATRIA", r"FISIATRIA|MEDICINA FISICA Y REHABILITACION"),
    ("EQUIPO_INTERDISCIPLINARIO", r"EQUIPO INTERDISCIPLINARIO"),
    ("TERAPIA_OCUPACIONAL", r"TERAPIA OCUPACIONAL"),
    ("FONOAUDIOLOGIA", r"FONOAUDIOLOGIA|TERAPIA DEL? LENGUAJE"),
    ("TERAPIA_RESPIRATORIA", r"TERAPIA RESPIRATORIA"),
    ("FISIOTERAPIA", r"TERAPIAS? FISICAS?|FISIOTERAPIA"),
]
_VERBO_REMISION = r"(?:REMIT\w*|REMISION|VALORACION POR|INTERCONSULTA\w*|SE SOLICITA|SE ORDENA|CONTROL POR|MANEJO POR)"


# Sección donde el médico dice cómo sigue el proceso del paciente (PROMOVER, 2026-11).
_SECCION_ANALISIS = (
    r"ANALISIS Y (?:PLAN|MANEJO|CONDUCTA)|PLAN DE MANEJO|PLAN Y MANEJO|CONDUCTA|PLAN DE TRATAMIENTO"
    r"|ORDENES MEDICAS|\bANALISIS\b|\bPLAN\s*:"
)


def _especialidad_indicada(t: str) -> str | None:
    """Especialidad que la historia indica de forma explícita. Primero se busca en la sección de
    análisis y manejo (cualquier mención); si no hay sección o no es concluyente, en todo el texto
    con un verbo de remisión. Si hay más de una distinta, no se elige ninguna."""
    if m := re.search(_SECCION_ANALISIS, t):
        seccion = t[m.start():]
        posiciones = {}
        for cat, patron in _ESPECIALIDADES_HISTORIA:
            if hallada := re.search(patron, seccion):
                posiciones[cat] = hallada.start()
        if len(posiciones) == 1:
            return next(iter(posiciones))
        if len(posiciones) > 1:
            # «Se indica valoración por fisioterapia y posterior remisión a fisiatría»: manda la
            # primera; las demás quedan para después. Si no hay ese orden explícito, no se elige.
            orden = sorted(posiciones, key=posiciones.get)
            despues = r"(?:POSTERIOR\w*|LUEGO|DESPUES|SEGUN EVOLUCION|DE SER NECESARIO|SI ES NECESARIO)"
            if all(re.search(rf"{despues}[^\n]{{0,40}}$", seccion[:posiciones[c]]) for c in orden[1:]):
                return orden[0]
            return None
    halladas = {
        categoria
        for categoria, patron in _ESPECIALIDADES_HISTORIA
        if re.search(rf"{_VERBO_REMISION}[^\n]{{0,40}}?(?:{patron})", t)
    }
    return halladas.pop() if len(halladas) == 1 else None


def _fecha(patron_rotulo: str, t: str) -> tuple[date | None, str] | None:
    """Primera fecha rotulada. Un año fuera de rango (el OCR lee 2076 o 2028) se devuelve como
    texto dudoso, sin interpretar."""
    if m := re.search(rf"(?:{patron_rotulo})[^\d\n]{{0,20}}{_FECHA}", t):
        f = interpretar_fecha(m[1])
        if f and not (date.today().year - 3 <= f.year <= date.today().year + 2):
            f = None
        return f, m[1]
    return None


# Lugares donde «PROMOVER» aparece sin que PROMOVER haya emitido el documento: como prestador
# al que se direcciona, en datos de contacto que otra IPS imprime o en la remisión.
_PROMOVER_COMO_DESTINO = r"PROMOVER\W{0,5}(?:TEL|DIRECCION|UPI)|\*+ ?PROMOVER|NOMBRE: ?PROMOVER"
_OTRO_EMISOR = (
    r"COMFANDI|VIVA 1A|IPS ?MEDIC|FIDEM|VIRREY|CLINICA|HOSPITAL|SOLICITUDES EXTERNAS|DIRECCIONAMIENTO"
    r"|SERVICIOS AUTORIZADOS|CENTRO MEDICO|IMBANACO|VERSALLES"
)


def extraer(texto: str) -> Extraccion:
    t = normalizar(texto)
    r = Extraccion(tipo_documento=tipo_documento(t))

    # Documento de identidad: solo si viene rotulado. Se evita el documento del médico
    # («Profesional ... Documento», «Registro médico») y el NIT del prestador.
    for m in re.finditer(
        # [IL1]DENTIFICACION: el OCR suele confundir la I mayúscula con L o 1.
        r"(?:\bC\.? ?C\b\.?|\bT\.? ?I\b\.?|\bR\.? ?C\b\.?|\bP\.? ?T\b\.?|CEDULA|[IL1]DENTIFICACION|[IL1]DENTIFICADO\(?A?\)?"
        r"|DOCUMENTO|NUMERO DOCUMENTO)[^\d\n]{0,25}(\d[\d. ]{4,13}\d)", t
    ):
        previo = t[max(0, m.start() - 60):m.start()]
        # «Registro médico» es del profesional; «Registro civil» es un tipo de documento del paciente.
        if re.search(r"PROFESIONAL|REMISOR|MEDICO|REGISTRO (?:MEDICO|PROFESIONAL)|\bRM\b|FIRMADO|NIT",
                     previo.splitlines()[-1] if previo else ""):
            continue
        digitos = re.sub(r"\D", "", m[1])
        if 6 <= len(digitos) <= 11:
            r.campos.append(Campo("DOCUMENTO", digitos, "ALTA"))
            break

    for m in re.finditer(
        r"(?:NOMBRE DEL PACIENTE|NOMBRE PACIENTE|PAC[IL1]ENTE|NOMBRES? Y APELLIDOS|NOMBRE COMPLETO|NOMBRES?)"
        r"\s*[:\-]\s*([A-ZÑ ]{5,60})", t
    ):
        # «NOMBRE: <prestador>, HABILITACION: 7600…» es el nombre de la IPS, no del paciente.
        if re.match(r"\s*,?\s*(?:\w*ACION|NIT|CODIGO)\b", t[m.end():m.end() + 25]):
            continue
        nombre = re.sub(
            r"\s+(?:C ?C|T ?I|DOCUMENTO|[IL1]DENTIFICA\w*|EDAD|EPS|FECHA|SEXO|TIPO|TELEFONO|NIT|CONTRATO|REGIMEN|AFILIA\w*)\b.*$",
            "", m[1]
        ).strip()
        # Letras sueltas al final: restos de «C.C.» o «T.I.» cortados por el OCR («LAURA PRUEBA VEINTE C»).
        nombre = re.sub(r"(?:\s+[A-Z])+$", "", nombre)
        # «TIPO DE PACIENTE: CONSULTA EXTERNA» (el OCR lo parte en «CON ULTA EXTERNA») no es un nombre.
        if len(nombre.split()) >= 2 and not re.search(
            r"PROMOVER|SALUD|AMBULATORIO|AFILIADO|PLAN |IPS|CLINICA|EPS|TERAPIAS|EXTERN|CONSULTA|ULTA\b"
            r"|HOSPITALI|URGENCIA|PARTICULAR|CONTRIBUTIV|SUBSIDIAD|COTIZANTE|BENEFICIARIO|SERVICIO|ESPECIALIDAD",
            nombre,
        ):
            r.campos.append(Campo("NOMBRE", nombre, "MEDIA"))
            break

    if re.search(r"SALUD ?TOTAL|EPS ?0?02\b", t):
        r.campos.append(Campo("EPS", "SALUD_TOTAL", "ALTA"))
    elif re.search(r"SERVICIO OCCIDENTAL DE SALUD|\bS\.? ?O\.? ?S\b|SOS[- ]PGP|EPS ?0?18\b", t):
        r.campos.append(Campo("EPS", "SOS", "ALTA"))
    # Sin el nombre de la EPS, el formato la delata (criterio del equipo al calibrar, 2026-12):
    # los direccionamientos y las historias de Virrey Solís son de Salud Total; Comfandi atiende a SOS.
    elif re.search(r"VIRREY SOL|SERVICIOS DIRECCIONADOS|DIRECCIONAMIENTO CONSULTAS PARAMEDICAS", t):
        r.campos.append(Campo("EPS", "SALUD_TOTAL", "MEDIA"))
    elif re.search(r"COMFANDI", t):
        r.campos.append(Campo("EPS", "SOS", "MEDIA"))

    # Servicio: la línea del procedimiento (con o sin código CUPS delante). Se saltan el título
    # del formato y el nombre del prestador («PROMOVER SAS MD TERAPIAS CALI»).
    # Solo en órdenes, autorizaciones y planes: en la historia esa línea suele ser el motivo de
    # consulta («Consulta: dolor lumbar…»), que es texto clínico y no se guarda.
    for m in [] if r.tipo_documento not in ("ORDEN", "AUTORIZACION", "PLAN") else re.finditer(
        r"(?:\b\d{6}\b[^\n\w]{0,3})?((?:CONSULTAS PARAMEDICAS ?- ?)?\b(?:CONSULTA|TERAPIA|VALORACION|INGRESO)"
        r"[^\n]{6,100})(?=(?:\n([^\n]{0,60}))?)", t
    ):
        servicio = m[1].strip(" .-")
        if re.match(r"CONSULTA\s*:", servicio):
            continue  # «Consulta: …» es el motivo de consulta, no el servicio
        # La línea se cortó («CONSULTA DE PRIMERA VEZ POR» / «- FONOAUDIOLOGIA»): se une con la siguiente.
        if re.search(r"\b(?:POR|DE|DEL|EN|Y)$", servicio) and m[2]:
            servicio = f"{servicio} {m[2].strip(' .-—|')}".strip()
        # Lo que sigue a la cantidad no es el servicio («TERAPIA FISICA INTEGRAL 10 SE ENVIA NUEVAMENTE…»).
        # Las columnas de la tabla que siguen a la descripción tampoco («… FRECUENCIA: CADA 24 HORAS 20»).
        servicio = re.sub(r"\s+(?:FRECUENCIA|CANTIDAD|ESPECIFICACION\w*|CADA \d)\b.*$", "", servicio)
        servicio = re.sub(r"\s+\d{1,3}\s+(?!SESION).*$", "", servicio).strip(" .-")
        # Una fecha pegada al final es de otra columna («… (BLOQUEO - 01/09/2026»); el paréntesis
        # que quedó abierto se cierra.
        servicio = re.sub(r"[\s\-–]*\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}.*$", "", servicio).strip(" .-–")
        if servicio.count("(") > servicio.count(")"):
            servicio += ")"
        # Basura del OCR («TERAPIA .. _ 17 - CE E»): se exigen al menos dos palabras reales.
        if len(re.findall(r"[A-Z]{4,}", servicio)) < 2 or servicio == "CONSULTAS PARAMEDICAS":
            continue  # el título del formato tampoco es el servicio
        if not re.search(r"POR UTILI|ORDEN DE|\bNIT\b|CODIGO|PROMOVER|TERAPIAS CALI|CONSULTA EXTERNA", servicio):
            r.campos.append(Campo("SERVICIO", servicio, "MEDIA"))
            break

    # Diagnóstico: solo el código CIE-10, no la descripción. «R25.2» -> R252.
    if m := re.search(
        r"(?:DIAGNOSTICOS?|\bDX\b(?: PPAL)?|CIE-? ?10)[^\n]{0,40}?\b([A-TV-Z]\d{2})(?:\.?([0-9X]))?\b", t
    ):
        r.campos.append(Campo("DIAGNOSTICO", m[1] + (m[2] or ""), "MEDIA"))

    if hallada := _fecha(
        r"FECHA(?: DE)? (?:EMISION|EXPEDICION|ORDEN|SOLICITUD|AUTORIZACION|ATENCION|APERTURA)"
        r"|EXPEDID[AO]|FECHA EXPE\w*|F\. ?EXPEDICION|FECHA Y HORA(?: DE SOLICITUD)?|CREACION|NUMERO AUTORIZACION[^\n]*FECHA",
        t,
    ):
        f, crudo = hallada
        r.campos.append(Campo("FECHA_EMISION", f.isoformat() if f else crudo, "ALTA" if f else "BAJA"))

    if hallada := _fecha(
        r"FECHA (?:DE )?VENCIMIENTO|VENCIMIENTO|VENCE|VALID[AO] (?:DESDE [^\n]{0,30}?)?HASTA"
        r"|VIGEN\w+ HASTA|VIGENCIA|DESDE [^\n]{0,15}HASTA",
        t,
    ):
        f, crudo = hallada
        r.fecha_vencimiento = f
        r.fecha_vencimiento_texto = crudo
        r.campos.append(Campo("FECHA_VENCIMIENTO", f.isoformat() if f else crudo, "ALTA" if f else "BAJA"))

    # Fecha de nacimiento: el bot la usa en lugar de preguntar la edad. Solo si es clara y pasada.
    if m := re.search(rf"(?:FECHA (?:DE )?NACIMIENTO|F\.? ?(?:DE )?NAC\w*|FEC\.? ?NAC\w*|NACIMIENTO)[^\d\n]{{0,20}}{_FECHA}", t):
        f = interpretar_fecha(m[1])
        if f and 1900 <= f.year and f <= date.today():
            r.campos.append(Campo("FECHA_NACIMIENTO", f.isoformat(), "ALTA"))

    if m := re.search(
        r"(?:NUMERO (?:DE )?(?:ORDEN|AUTORIZACION)|ORDEN MEDICA|CONSECUTIVO|DP ANTERIOR"
        r"|(?:AUTORIZACION|ORDEN|OPS)\s*(?:N[O°º.]{0,2}|NUMERO|#))\s*[:\-]?\s*([A-Z0-9][A-Z0-9\-]{3,19})\b",
        t,
    ):
        if re.search(r"\d", m[1]):
            r.campos.append(Campo("NUMERO_ORDEN", m[1], "MEDIA"))

    # Salud Total (RB-062): si el campo tiene valor, la autorización podría estar utilizada.
    # Se exige el «:» para no confundir el campo con el título del formato. No se depende del
    # «N.º» inicial porque el OCR lo lee de muchas formas.
    if m := re.search(r"ORDEN DE DIRECCIONAMIENTO[ \t]*:[ \t]*([A-Z0-9\-]{3,20})?", t):
        valor = m[1] or ""
        r.direccionamiento_con_valor = bool(re.search(r"\d", valor))

    if m := re.search(r"PAG(?:INA|\.)?\s*(\d{1,3})\s*(?:DE|/)\s*(\d{1,3})", t):
        actual, total = int(m[1]), int(m[2])
        if 1 <= actual <= total:
            r.pagina_actual, r.pagina_total = actual, total

    r.emitida_por_promover = (
        "PROMOVER" in t
        and not re.search(_OTRO_EMISOR, t)
        and not re.search(_PROMOVER_COMO_DESTINO, t)
    )
    if r.tipo_documento == "HISTORIA":
        r.especialidad_en_historia = _especialidad_indicada(t)

    return r
