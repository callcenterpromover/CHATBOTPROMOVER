"""Pruebas de extracción y reglas con textos ficticios (casos del documento 08)."""

from datetime import date

import pytest

from promover_worker.extraccion import extraer, interpretar_fecha
from promover_worker.reglas import calcular_estado, clasificar_servicio, comparar_nombre, evaluar

HOY = date(2026, 11, 14)

ORDEN = """
IPS EJEMPLO S.A.S.
ORDEN DE SERVICIO
Paciente: MARIA EJEMPLO UNO
C.C. 1.000.000.001   Edad: 41
EPS: SALUD TOTAL
Fecha de expedición: 02/11/2026
Servicio: Terapia física integral
Diagnóstico: M545 LUMBAGO NO ESPECIFICADO
Válida hasta: 19/11/2026
Orden No. 778899
"""

HISTORIA_P2 = """
HISTORIA CLINICA
Nombre: JORGE EJEMPLO CUATRO   Identificación: 1000000004
Enfermedad actual: paciente refiere dolor.
Plan: se remite a Fisiatría para valoración.
Página 2 de 4
"""

SOLICITUD = {
    "nombre": "María Ejemplo Uno (ficticio)", "documento": "1000000001", "eps": "SALUD_TOTAL",
    "servicio_texto": "Terapia física integral", "categoria_probable": "SIN_CLASIFICAR",
    "clasificacion_confianza": None, "estado": "ESPERANDO_ORDEN", "orden_estado": "NO_RECIBIDA",
    "historia_estado": "NO_RECIBIDA", "plan_estado": "NO_REQUERIDO",
    "autorizacion_estado": "NO_DETERMINADA", "revision_humana": "PENDIENTE", "edad": 41,
}


def codigos(resultado):
    return {a["codigo"] for a in resultado["alertas"]}


# ---------------------------------------------------------------- extracción

def test_extrae_campos_de_una_orden_clara():
    ex = extraer(ORDEN)
    assert ex.tipo_documento == "ORDEN"
    assert ex.valor("DOCUMENTO") == "1000000001"
    assert ex.valor("NOMBRE") == "MARIA EJEMPLO UNO"
    assert ex.valor("EPS") == "SALUD_TOTAL"
    assert ex.valor("SERVICIO") == "TERAPIA FISICA INTEGRAL"
    assert ex.valor("DIAGNOSTICO") == "M545"
    assert ex.valor("FECHA_EMISION") == "2026-11-02"
    assert ex.fecha_vencimiento == date(2026, 11, 19)
    assert ex.valor("NUMERO_ORDEN") == "778899"


def test_no_inventa_campos_que_no_estan():
    ex = extraer("Texto cualquiera sin rótulos 123456789 ni fechas claras")
    assert ex.campos == []
    assert ex.tipo_documento == "DESCONOCIDO"
    assert ex.fecha_vencimiento is None


def test_historia_detecta_paginacion_y_especialidad():
    ex = extraer(HISTORIA_P2)
    assert ex.tipo_documento == "HISTORIA"
    assert (ex.pagina_actual, ex.pagina_total) == (2, 4)
    assert ex.especialidad_en_historia == "FISIATRIA"


def test_historia_con_dos_especialidades_no_elige():
    ex = extraer("HISTORIA CLINICA\nSe remite a Ortopedia.\nValoración por Fisiatría.")
    assert ex.especialidad_en_historia is None


@pytest.mark.parametrize("crudo,esperado", [
    ("19/11/2026", date(2026, 11, 19)),
    ("2026-11-19", date(2026, 11, 19)),
    ("19 de noviembre de 2026", date(2026, 11, 19)),
    ("0?/11/2026", None),
    ("31/02/2026", None),
    ("1O/11/2026", None),  # letra O en vez de cero: no se corrige
])
def test_fechas_no_se_adivinan(crudo, esperado):
    assert interpretar_fecha(crudo) == esperado


def test_fecha_de_vencimiento_dudosa_queda_con_baja_confianza():
    ex = extraer("ORDEN DE SERVICIO\nVálida hasta: 0?/11/2026")
    assert ex.fecha_vencimiento is None
    assert ex.fecha_vencimiento_texto == "0?/11/2026"
    assert [c.confianza for c in ex.campos if c.campo == "FECHA_VENCIMIENTO"] == ["BAJA"]


def test_autorizacion_salud_total_con_y_sin_direccionamiento():
    con = extraer("CONSULTAS PARAMEDICAS - ORDEN DE DIRECCIONAMIENTO\nN.º ORDEN DE DIRECCIONAMIENTO: 445566")
    sin = extraer("CONSULTAS PARAMEDICAS - ORDEN DE DIRECCIONAMIENTO\nN.º ORDEN DE DIRECCIONAMIENTO:\nPaciente: X Y")
    # El direccionamiento de Salud Total se maneja como orden (PROMOVER, 2026-11).
    assert con.tipo_documento == "ORDEN" and con.direccionamiento_con_valor is True
    assert sin.direccionamiento_con_valor is False


def test_autorizacion_sos_se_reconoce():
    ex = extraer("SERVICIO OCCIDENTAL DE SALUD\nP-AUTORIZACION DE SERVICIOS DE SALUD\nAutorización No. OPS-000123")
    assert ex.tipo_documento == "AUTORIZACION"
    assert ex.valor("EPS") == "SOS"
    assert ex.valor("NUMERO_ORDEN") == "OPS-000123"


# ---------------------------------------------------------------- clasificación

@pytest.mark.parametrize("texto,categoria", [
    ("UPI osteomuscular", "ORTOPEDIA"),
    ("Terapias físicas", "FISIOTERAPIA"),
    ("Terapia ocupacional", "TERAPIA_OCUPACIONAL"),
    ("Terapia de lenguaje", "FONOAUDIOLOGIA"),
    ("Maxilofacial", "FONOAUDIOLOGIA"),
    ("Terapia respiratoria", "TERAPIA_RESPIRATORIA"),
    ("Infiltración de rodilla", "INFILTRACIONES"),
    ("Radiografía de tórax", "FUERA_DE_ALCANCE"),
    ("Algo desconocido", "SIN_CLASIFICAR"),
])
def test_clasificacion_por_texto(texto, categoria):
    assert clasificar_servicio(texto)[0] == categoria


def test_orden_generica_queda_con_baja_confianza():
    cat, _, conf, generica = clasificar_servicio("Consulta de primera vez por fisiatría y rehabilitación")
    assert (cat, conf, generica) == ("FISIATRIA", "BAJA", True)


# ---------------------------------------------------------------- evaluación

def test_orden_completa_y_legible():
    r = evaluar(SOLICITUD, extraer(ORDEN), "LEGIBLE", hoy=HOY)
    assert r["estado"] == "COMPLETADO"
    assert r["solicitud"]["orden_estado"] == "LEGIBLE"
    assert r["solicitud"]["categoria_probable"] == "FISIOTERAPIA"
    assert r["solicitud"]["orden_vencimiento"] == "2026-11-19"
    assert r["solicitud"]["estado"] == "ESPERANDO_HISTORIA"  # falta la historia (RB-002)
    assert codigos(r) == set()
    verificaciones = {c["campo"]: c["verificacion"] for c in r["campos"]}
    assert verificaciones["DOCUMENTO"] == "COINCIDE"
    assert verificaciones["NOMBRE"] == "COINCIDE"


def test_documento_distinto_genera_discrepancia_sin_elegir():
    s = {**SOLICITUD, "documento": "1000000999"}
    r = evaluar(s, extraer(ORDEN), "LEGIBLE", hoy=HOY)
    assert "DISCREPANCIA_DOCUMENTO" in codigos(r)
    assert "documento" not in r["solicitud"]  # el dato declarado no se sobrescribe
    assert next(c for c in r["campos"] if c["campo"] == "DOCUMENTO")["verificacion"] == "DISCREPANCIA"


def test_documento_ilegible_pide_reenvio():
    r = evaluar(SOLICITUD, extraer(""), "ILEGIBLE", hoy=HOY, tipo_declarado="ORDEN")
    assert r["estado"] == "REENVIO_REQUERIDO"
    assert r["campos"] == []
    assert r["solicitud"]["orden_estado"] == "ILEGIBLE"
    assert r["solicitud"]["estado"] == "DOCUMENTOS_POR_REENVIAR"


def test_historia_con_paginas_faltantes():
    s = {**SOLICITUD, "nombre": "Jorge Ejemplo Cuatro", "documento": "1000000004", "orden_estado": "LEGIBLE"}
    r = evaluar(s, extraer(HISTORIA_P2), "LEGIBLE", hoy=HOY, paginas_historia_previas=1)
    assert r["solicitud"]["historia_estado"] == "POSIBLEMENTE_INCOMPLETA"
    assert "HISTORIA_POSIBLEMENTE_INCOMPLETA" in codigos(r)
    assert r["solicitud"]["estado"] == "PENDIENTE_VERIFICACION_HUMANA"


def test_orden_generica_se_orienta_con_la_historia():
    s = {**SOLICITUD, "orden_estado": "LEGIBLE", "categoria_probable": "FISIATRIA", "clasificacion_confianza": "BAJA"}
    texto = "HISTORIA CLINICA\nPlan: valoración por Ortopedia.\nPágina 1 de 1"
    r = evaluar(s, extraer(texto), "LEGIBLE", hoy=HOY)
    assert r["solicitud"]["categoria_probable"] == "ORTOPEDIA"
    assert "RB-010" in r["solicitud"]["clasificacion_motivo"]


def test_contradiccion_entre_orden_e_historia_no_reclasifica():
    s = {**SOLICITUD, "orden_estado": "LEGIBLE", "categoria_probable": "FISIOTERAPIA", "clasificacion_confianza": "ALTA"}
    r = evaluar(s, extraer(HISTORIA_P2.replace("Página 2 de 4", "")), "LEGIBLE", hoy=HOY)
    assert "categoria_probable" not in r["solicitud"]
    assert "CLASIFICACION_CONTRADICTORIA" in codigos(r)


def test_orden_de_promover_se_respeta():
    texto = ORDEN.replace("IPS EJEMPLO S.A.S.", "PROMOVER S.A.S.").replace("Terapia física integral", "Fisioterapia")
    r = evaluar(SOLICITUD, extraer(texto), "LEGIBLE", hoy=HOY)
    assert r["solicitud"]["clasificacion_confianza"] == "ALTA"
    assert "RB-011" in r["solicitud"]["clasificacion_motivo"]


def test_vencimiento_proximo_y_vencido():
    proxima = evaluar(SOLICITUD, extraer(ORDEN.replace("19/11/2026", "16/11/2026")), "LEGIBLE", hoy=HOY)
    vencida = evaluar(SOLICITUD, extraer(ORDEN.replace("19/11/2026", "01/11/2026")), "LEGIBLE", hoy=HOY)
    assert "ORDEN_PROXIMA_A_VENCER" in codigos(proxima)
    assert "ORDEN_POSIBLEMENTE_VENCIDA" in codigos(vencida)


def test_fecha_dudosa_no_declara_vencimiento():
    r = evaluar(SOLICITUD, extraer(ORDEN.replace("19/11/2026", "0?/11/2026")), "LEGIBLE", hoy=HOY)
    assert "orden_vencimiento" not in r["solicitud"]
    assert r["solicitud"]["orden_vencimiento_confianza"] == "BAJA"
    assert "FECHA_VENCIMIENTO_NO_CONFIRMADA" in codigos(r)


def test_imagen_dudosa_baja_la_confianza():
    r = evaluar(SOLICITUD, extraer(ORDEN), "POSIBLEMENTE_ILEGIBLE", hoy=HOY)
    assert r["solicitud"]["orden_estado"] == "RECIBIDA_PENDIENTE_REVISION"
    assert all(c["confianza"] == "BAJA" for c in r["campos"])
    assert "FECHA_VENCIMIENTO_NO_CONFIRMADA" in codigos(r)


def test_menor_de_16_con_especialista():
    s = {**SOLICITUD, "edad": 12, "servicio_texto": "Consulta con fisiatría"}
    r = evaluar(s, extraer(ORDEN.replace("Terapia física integral", "Consulta con fisiatría")), "LEGIBLE", hoy=HOY)
    assert "MENOR_16_ESPECIALISTA" in codigos(r)


def test_autorizacion_posiblemente_utilizada():
    texto = "SALUD TOTAL\nCONSULTAS PARAMEDICAS - ORDEN DE DIRECCIONAMIENTO\nN.º ORDEN DE DIRECCIONAMIENTO: 445566"
    r = evaluar(SOLICITUD, extraer(texto), "LEGIBLE", hoy=HOY)
    assert r["solicitud"]["autorizacion_estado"] == "POSIBLEMENTE_UTILIZADA"
    assert "AUTORIZACION_POSIBLEMENTE_UTILIZADA" in codigos(r)


def test_tipo_no_identificado_alerta():
    r = evaluar(SOLICITUD, extraer("texto legible pero sin rótulos conocidos"), "LEGIBLE", hoy=HOY)
    assert "TIPO_DOCUMENTO_NO_IDENTIFICADO" in codigos(r)


def test_revision_humana_completada_no_se_pisa():
    s = {**SOLICITUD, "revision_humana": "COMPLETADA", "categoria_probable": "ORTOPEDIA", "estado": "LISTA_PARA_REVISION"}
    r = evaluar(s, extraer(ORDEN), "LEGIBLE", hoy=HOY)
    assert "categoria_probable" not in r["solicitud"]
    assert "estado" not in r["solicitud"]


def test_confirmacion_humana_de_documentos_no_se_degrada():
    s = {**SOLICITUD, "orden_estado": "CONFIRMADA_HUMANAMENTE"}
    r = evaluar(s, extraer(ORDEN), "POSIBLEMENTE_ILEGIBLE", hoy=HOY)
    assert "orden_estado" not in r["solicitud"]


def test_documento_ilegible_sin_tipo_no_dania_una_orden_ya_legible():
    s = {**SOLICITUD, "orden_estado": "LEGIBLE"}
    r = evaluar(s, extraer(""), "ILEGIBLE", hoy=HOY)
    assert r["estado"] == "REENVIO_REQUERIDO"
    assert "orden_estado" not in r["solicitud"]
    assert "DOCUMENTO_ILEGIBLE" in codigos(r)


def test_con_varios_documentos_se_conserva_la_fecha_que_vence_primero():
    s = {**SOLICITUD, "orden_vencimiento": "2026-11-16", "orden_vencimiento_confianza": "ALTA"}
    texto = "SALUD TOTAL\nCONSULTAS PARAMEDICAS - ORDEN DE DIRECCIONAMIENTO\nVigencia hasta: 09/12/2026"
    r = evaluar(s, extraer(texto), "LEGIBLE", hoy=HOY)
    assert "orden_vencimiento" not in r["solicitud"]
    mas_cercana = evaluar(s, extraer(texto.replace("09/12/2026", "15/11/2026")), "LEGIBLE", hoy=HOY)
    assert mas_cercana["solicitud"]["orden_vencimiento"] == "2026-11-15"


# ---------------------------------------------------------------- utilidades

def test_comparar_nombre():
    assert comparar_nombre("María Ejemplo Uno (ficticio)", "MARIA EJEMPLO UNO") == "COINCIDE"
    assert comparar_nombre("María Ejemplo Uno", "PEDRO PRUEBA DOS") == "DISCREPANCIA"
    assert comparar_nombre(None, "MARIA EJEMPLO") == "SIN_COMPARAR"


def test_estado_lista_para_revision_solo_si_no_falta_nada():
    completa = {**SOLICITUD, "orden_estado": "LEGIBLE", "historia_estado": "RECIBIDA_PENDIENTE_REVISION",
                "categoria_probable": "FISIOTERAPIA"}
    assert calcular_estado(completa, False) == "LISTA_PARA_REVISION"
    assert calcular_estado(completa, True) == "PENDIENTE_VERIFICACION_HUMANA"
    assert calcular_estado({**completa, "plan_estado": "REQUERIDO_PENDIENTE"}, False) == "ESPERANDO_PLAN"
    assert calcular_estado({**completa, "eps": "OTRA"}, False) == "PENDIENTE_VERIFICACION_HUMANA"


def test_flujo_corto_completa_datos_vacios_con_lo_leido_sin_pisar_lo_escrito():
    # El bot ya no pregunta EPS ni servicio: los toma la orden.
    vacia = {**SOLICITUD, "nombre": None, "documento": None, "eps": "SIN_DEFINIR", "servicio_texto": None}
    r = evaluar(vacia, extraer(ORDEN), "LEGIBLE", hoy=HOY)
    assert r["solicitud"]["documento"] == "1000000001"
    assert r["solicitud"]["nombre"] == "Maria Ejemplo Uno"
    assert r["solicitud"]["eps"] == "SALUD_TOTAL"
    assert r["solicitud"]["servicio_texto"].lower().startswith("terapia fisica integral")
    # Lo que escribió el paciente no se toca.
    r2 = evaluar(SOLICITUD, extraer(ORDEN), "LEGIBLE", hoy=HOY)
    assert not {"documento", "nombre", "eps", "servicio_texto"} & r2["solicitud"].keys()
    # Con lectura dudosa no se llena nada.
    r3 = evaluar(vacia, extraer(ORDEN), "POSIBLEMENTE_ILEGIBLE", hoy=HOY)
    assert "documento" not in r3["solicitud"]


def test_estado_con_plan_no_espera_orden_ni_historia():
    con_plan = {**SOLICITUD, "plan_estado": "RECIBIDO", "categoria_probable": "FISIOTERAPIA"}
    assert calcular_estado(con_plan, False) == "LISTA_PARA_REVISION"
    assert calcular_estado({**SOLICITUD, "categoria_probable": "FISIOTERAPIA"}, False) == "ESPERANDO_ORDEN"
    sin_servicio = {**con_plan, "servicio_texto": None}
    assert calcular_estado(sin_servicio, False) == "PENDIENTE_VERIFICACION_HUMANA"


def test_historia_no_guarda_el_motivo_de_consulta_como_servicio():
    ex = extraer("HISTORIA CLINICA\nPaciente: ANA EJEMPLO DOS\nConsulta: dolor lumbar de dos meses de evolucion\n")
    assert ex.valor("SERVICIO") is None
    orden = extraer("ORDEN MEDICA\nConsulta: dolor lumbar\nTerapia fisica integral 10 sesiones")
    assert orden.valor("SERVICIO") == "TERAPIA FISICA INTEGRAL 10 SESIONES"


def test_calibracion_2026_12_servicio_eps_documento_y_nombre():
    # Línea del servicio cortada en dos (direccionamiento de Virrey Solís) y EPS por el formato.
    d = extraer("DIRECCIONAMIENTO CONSULTAS PARAMEDICAS\nDOCUMENTO: REGISTRO CIVIL DOCUMENTO: 1100000099\n"
                "NOMBRE: ANA EJEMPLO TRES CONTRATO: 9000\nSERVICIOS DIRECCIONADOS\n"
                "8902100000 1 CONSULTAS PARAMEDICAS - CONSULTA DE PRIMERA VEZ POR\n- FONOAUDIOLOGIA\n")
    assert d.valor("SERVICIO") == "CONSULTAS PARAMEDICAS - CONSULTA DE PRIMERA VEZ POR FONOAUDIOLOGIA"
    assert d.valor("EPS") == "SALUD_TOTAL"
    assert d.valor("DOCUMENTO") == "1100000099"
    assert d.valor("NOMBRE") == "ANA EJEMPLO TRES"
    # Lo que sigue a la cantidad no es el servicio; basura del OCR no se toma como servicio.
    o = extraer("SOLICITUDES EXTERNAS\nSOS PGP\n931001 TERAPIA FISICA INTEGRAL 10 SE ENVIA NUEVAMENTE ORDEN DE TERAPIAS\n")
    assert o.valor("SERVICIO") == "TERAPIA FISICA INTEGRAL"
    # Una fecha de otra columna al final no es parte del servicio; el paréntesis abierto se cierra.
    b = extraer("ORDEN MEDICA\nSOS PGP\n890264 CONSULTA DE PRIMERA VEZ POR ESPECIALISTA EN MEDICINA FISICA Y REHABILITACION (BLOQUEO - 01/09/2026\n")
    assert b.valor("SERVICIO") == "CONSULTA DE PRIMERA VEZ POR ESPECIALISTA EN MEDICINA FISICA Y REHABILITACION (BLOQUEO)"
    assert extraer("ORDEN MEDICA\n... FISIOTERAPIA .. _ 17 - CE E\n").valor("SERVICIO") is None
    assert extraer("ORDEN MEDICA\nIPS COMFANDI TORRES\n").valor("EPS") == "SOS"


def test_nombre_del_prestador_no_es_el_del_paciente():
    ex = extraer("HISTORIA CLINICA\nNOMBRE: IPS EJEMPLO SUR, HABILITACION: 760010000000\nNOMBRE: ANA EJEMPLO CUATRO FECHA ATENCION: 2026-11-28\n")
    assert ex.valor("NOMBRE") == "ANA EJEMPLO CUATRO"


def test_orden_sin_servicio_no_pisa_la_clasificacion_de_la_historia():
    ya = {**SOLICITUD, "categoria_probable": "FISIOTERAPIA", "clasificacion_confianza": "MEDIA"}
    r = evaluar(ya, extraer("ORDEN MEDICA\nDOCUMENTO: CC 1000000001\n"), "LEGIBLE", hoy=HOY)
    assert "categoria_probable" not in r["solicitud"]


def test_historia_primero_fisioterapia_y_posterior_fisiatria():
    ex = extraer("HISTORIA CLINICA\nANALISIS Y PLAN DE MANEJO:\nSE INDICA VALORACION POR FISIOTERAPIA Y POSTERIOR "
                 "REMISION A FISIATRIA PARA DEFINIR CONDUCTA\n")
    assert ex.especialidad_en_historia == "FISIOTERAPIA"
    # Sin orden explícito entre las dos, no se elige.
    ex2 = extraer("HISTORIA CLINICA\nANALISIS Y PLAN DE MANEJO:\nVALORACION POR FISIOTERAPIA Y FISIATRIA\n")
    assert ex2.especialidad_en_historia is None


def test_direccionamiento_impreso_en_la_historia_no_es_autorizacion_usada():
    hist = extraer("HISTORIA CLINICA\nVIRREY SOLIS\nNO. ORDEN DE DIRECCIONAMIENTO: 00000-0000000001\nMOTIVO DE CONSULTA: DOLOR\n")
    r = evaluar(SOLICITUD, hist, "LEGIBLE", hoy=HOY)
    assert "AUTORIZACION_POSIBLEMENTE_UTILIZADA" not in codigos(r)
    orden = extraer("DIRECCIONAMIENTO CONSULTAS PARAMEDICAS\nNO. ORDEN DE DIRECCIONAMIENTO: 00000-0000000001\n")
    assert "AUTORIZACION_POSIBLEMENTE_UTILIZADA" in codigos(evaluar(SOLICITUD, orden, "LEGIBLE", hoy=HOY))


def test_nombre_sin_letras_sueltas_al_final():
    ex = extraer("ORDEN MEDICA\nPaciente: LAURA PRUEBA VEINTE C.C. 1000000020")
    assert ex.valor("NOMBRE") == "LAURA PRUEBA VEINTE"


def test_fecha_de_nacimiento():
    assert extraer("HISTORIA CLINICA\nFecha de nacimiento: 15/03/1966").valor("FECHA_NACIMIENTO") == "1966-03-15"
    assert extraer("HISTORIA CLINICA\nF. Nacimiento: 2 DE MAYO DE 2015").valor("FECHA_NACIMIENTO") == "2015-05-02"
    assert extraer("HISTORIA CLINICA\nFecha de atencion: 15/03/2026").valor("FECHA_NACIMIENTO") is None


def test_tipo_de_paciente_no_es_el_nombre():
    # «TIPO DE PACIENTE: CONSULTA EXTERNA», partido por el OCR; el nombre real viene después.
    ex = extraer("HISTORIA CLINICA\nTipo de paciente: CON ULTA EXTERNA NO\nNombre del paciente: LAURA PRUEBA VEINTE")
    assert ex.valor("NOMBRE") == "LAURA PRUEBA VEINTE"
    assert extraer("HISTORIA CLINICA\nPaciente: CONSULTA EXTERNA").valor("NOMBRE") is None


# ---------------------------------------------------------------- calibración 2026-11

@pytest.mark.parametrize("texto,categoria", [
    ("Consulta de primera vez por fisioterapia (respiratoria)", "TERAPIA_RESPIRATORIA"),
    ("Consulta por fisioterapia (ocupacional)", "TERAPIA_OCUPACIONAL"),
    ("Fisioterapia (terapia fisica) rodilla", "FISIOTERAPIA"),
    ("Terapia fonoaudiologica integral", "FONOAUDIOLOGIA"),
])
def test_fisioterapia_con_parentesis_y_variantes(texto, categoria):
    assert clasificar_servicio(texto)[0] == categoria


@pytest.mark.parametrize("texto", [
    "Consultas paramedicas - Consulta de ingreso modelo fisioterapia y rehabilitacion",
    "890215 Consulta de primera vez por equipo interdisciplinario",
    "Valoracion por UPI osteomuscular",
    "Consulta de primera vez por especialista en medicina fisica y rehabilitacion",
])
def test_servicios_que_obligan_a_revisar_la_historia(texto):
    assert clasificar_servicio(texto)[3] is True


def test_especialidad_desde_la_seccion_de_analisis():
    texto = "HISTORIA CLINICA\nEnfermedad actual: dolor lumbar\nANALISIS Y PLAN\nPaciente con buena evolucion, continuar terapia ocupacional 10 sesiones"
    assert extraer(texto).especialidad_en_historia == "TERAPIA_OCUPACIONAL"


def test_fechas_con_mes_abreviado_y_anio_imposible():
    ex = extraer("DIRECCIONAMIENTO CONSULTAS PARAMEDICAS\nFecha Vencimiento: 22 Abr 2027")
    assert ex.valor("FECHA_VENCIMIENTO") == "2027-04-22"
    dudosa = extraer("ORDEN MEDICA\nFecha de expedicion: 04/11/2076")
    assert next(c for c in dudosa.campos if c.campo == "FECHA_EMISION").confianza == "BAJA"


def test_orden_de_clinica_con_medico_que_ordena():
    # Formato tipo «Nuestra Señora de los Remedios» leído por columnas (datos ficticios).
    texto = (
        "PAG1/1\nCONSECUTIVO: OR-1000001\nFECHA Y HORA DE SOLICITUO: 01/10/2026 13:20\n"
        "DATOS DEL PACIENTE\nPACLENTE: LAURA PRUEBA VEINTE, IDENTIFICADO(A) CON CC-1000000001\n"
        "REGIMEN/TIPO PACIENTE; CONTRIBUTIVO/COTIZANTE RESPONSABLE: SALUD TOTALEPS CONTRIBUTIVO\n"
        "CONSULTA EXTERNA -\nSERVICIO/UBICACION: CONSULTORIO/CONSULTA EXTERNA |HABITACION:\n"
        "TERAPIAS\nTERAPIA FISICA INTEGRAL FRECUENCIA: CADA 24 HORAS 20\nMEDICO QUE ORDENA\n"
    )
    ex = extraer(texto)
    assert ex.tipo_documento == "ORDEN"
    assert ex.valor("SERVICIO") == "TERAPIA FISICA INTEGRAL"
    assert ex.valor("EPS") == "SALUD_TOTAL"
    assert ex.valor("NOMBRE") == "LAURA PRUEBA VEINTE"


def test_pagina_de_copia_de_historia_es_historia():
    texto = "PAGINA 3 DE 3\nLA INFORMACION A CONTINUACION TRANSCRITA SON APARTES TOMADOS EN FIEL CO\nTERAPIA FISICA INTEGRAL"
    assert extraer(texto).tipo_documento == "HISTORIA"
