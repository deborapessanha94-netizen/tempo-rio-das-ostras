import {
  computeStationRainInRange,
  enrichAcumuladosWithLiveTelemetry,
  hasStationRainBuckets,
  selectLiveWindStation,
} from './liveTelemetry';
import { normalizeLiveInmetAlerts, reconcileLiveRainConsensus } from './liveRainConsensus';
import { calibrateOpenMeteoHourlyToBoletim } from './forecastHarmonizer';
import { parseTimestampBrtOrUtcMs } from './timezoneUtils';
import type { HeatIndicesDataset } from './heatIndex';
import type { WindRoseDataset, WindSampleRaw } from './windRose';

export {
  computeStationRainInRange,
  enrichAcumuladosWithLiveTelemetry,
  hasStationRainBuckets,
  selectLiveWindStation,
};
export type { HeatIndicesDataset, WindRoseDataset, WindSampleRaw };

export const SITE_BASE = '.';

export interface StationTempCurvePoint {
  hora: string;
  temp: number;
  temp_max?: number;
  temp_min?: number;
}

export interface StationDailyTempExtreme {
  data_iso: string;
  data_br: string;
  temp_max: number;
  hora_max: string;
  temp_min: number;
  hora_min: string;
  sensacao_max?: number | null;
  hora_sens_max?: string | null;
  sensacao_min?: number | null;
  hora_sens_min?: string | null;
}

export interface EstacaoPluvio {
  codigo: string;
  nome: string;
  nome_curto?: string;
  bairro?: string;
  rede: string;
  categoria: 'pws' | 'cemaden' | 'inea' | string;
  tipo?: string;
  tipo_label?: string;
  url?: string;
  url_portal?: string;
  lat?: number | null;
  lon?: number | null;
  temp_atual?: number | null;
  sensacao_atual?: number | null;
  umidade_atual?: number | null;
  temp_max_hoje?: number | null;
  hora_temp_max_hoje?: string | null;
  temp_min_hoje?: number | null;
  hora_temp_min_hoje?: string | null;
  temp_media_hoje?: number | null;
  sensacao_max_hoje?: number | null;
  hora_sensacao_max_hoje?: string | null;
  sensacao_min_hoje?: number | null;
  hora_sensacao_min_hoje?: string | null;
  temp_max_24h?: number | null;
  hora_temp_max_24h?: string | null;
  temp_min_24h?: number | null;
  hora_temp_min_24h?: string | null;
  sensacao_max_24h?: number | null;
  hora_sensacao_max_24h?: string | null;
  sensacao_min_24h?: number | null;
  hora_sensacao_min_24h?: string | null;
  temp_curva_hoje?: StationTempCurvePoint[];
  temp_ultimos_7d?: StationDailyTempExtreme[];
  ic_max_hoje?: number | null;
  hora_ic_max_hoje?: string | null;
  temp_pico_ic_hoje?: number | null;
  ur_pico_ic_hoje?: number | null;
  pressao_atual?: number | null;
  uv_atual?: number | null;
  radiacao_solar?: number | null;
  vento_atual?: number | null;
  rajada_atual?: number | null;
  vento_dir_graus?: number | null;
  vento_dir_cardinal?: string | null;
  vento_max_hoje?: number | null;
  hora_vento_max_hoje?: string | null;
  rajada_max_hoje?: number | null;
  hora_rajada_max_hoje?: string | null;
  vento_max_24h?: number | null;
  rajada_max_24h?: number | null;
  vento_hoje_amostras?: WindSampleRaw[];
  chuva_hoje?: number | null;
  chuva_taxa_atual?: number | null;
  inicio_chuva_hoje?: string | null;
  chuva_1h: number | null;
  chuva_4h: number | null;
  chuva_6h?: number | null;
  chuva_12h: number | null;
  chuva_24h: number | null;
  chuva_36h?: number | null;
  chuva_48h: number | null;
  chuva_96h: number | null;
  chuva_mes?: number | null;
  nivel_rio?: string | null;
  cota_normal?: string | null;
  cota_atencao?: string | null;
  cota_alerta?: string | null;
  cota_transbordo?: string | null;
  alerta_maximo_pct?: number | null;
  status_rio?: string | null;
  tendencia_rio?: string | null;
  chuva_pluvio_24h?: number | null;
  chuva_pluvio_96h?: number | null;
  ultima_leitura?: string;
  online?: boolean;
  ranking?: number | null;
}

export interface RiverHistoryPoint {
  datetime_brt: string;
  nivel: number;
  chuva: number;
  chuva_1h: number;
  chuva_24h: number;
  chuva_30d: number;
}

export interface RioJundiaData {
  codigo: string;
  nome: string;
  nome_curto: string;
  rede?: string;
  url: string;
  nivel_rio: string;
  cota_normal?: string;
  cota_atencao: string;
  cota_alerta: string;
  cota_transbordo: string;
  alerta_maximo_pct: number;
  status_rio: string;
  tendencia_rio: string;
  categoria?: string;
  url_portal?: string;
  online?: boolean;
  chuva_pluvio_1h?: number;
  chuva_pluvio_4h?: number;
  chuva_pluvio_24h: number;
  chuva_pluvio_30d?: number;
  chuva_pluvio_96h: number;
  chuva_hoje?: number | null;
  inicio_chuva_hoje?: string | null;
  ultima_leitura: string;
  historico_recente: RiverHistoryPoint[];
}

export interface UvTempoReal {
  estacao_referencia: string;
  nome_estacao: string;
  url_estacao: string;
  uv: number;
  radiacao_solar: number;
  hora_leitura: string;
}

export interface IneaCheiasStation {
  municipio: string;
  curso_dagua: string;
  nome_estacao: string;
  codigo?: string;
  ultima_leitura: string;
  status: string;
  tendencia?: string;
  chuva_1h?: string;
  chuva_4h?: string;
  chuva_6h?: string;
  chuva_12h?: string;
  chuva_24h?: string;
  chuva_36h?: string;
  chuva_48h?: string;
  chuva_96h?: string;
  chuva_30d?: string;
  nivel_rio: string;
  nivel_15min?: string;
  cota_atencao?: string;
  cota_alerta?: string;
  cota_transborda?: string;
  porcentagem_calha?: number | null;
  link?: string;
  eh_rio_das_ostras?: boolean;
}

export interface IneaMacaeOstrasStationRow {
  municipio: string;
  curso_agua: string;
  estacao: string;
  codigo?: string;
  tendencia?: string;
  leitura: string;
  status_bruto?: string;
  status: string;
  cor_badge?: string;
  fora_limite_seguranca?: boolean;
  nivel_atual_m: string;
  nivel_15min_m?: string;
  cota_atencao?: string;
  cota_alerta?: string;
  cota_transborda?: string;
  porcentagem_calha?: number | null;
  chuva_24h_mm?: string;
  chuva_96h_mm?: string;
  link?: string;
}

export interface IneaMacaeOstrasDataset {
  fonte?: string;
  url_oficial?: string;
  atualizacao?: string;
  bacia?: string;
  alerta_macae?: {
    tem_elevacao_fora_limite?: boolean;
    maior_nivel?: string;
    qtd_estacoes_elevadas?: number;
    estacoes_afetadas?: IneaMacaeOstrasStationRow[];
    resumo_texto?: string;
  };
  alerta_friburgo_cabeceiras?: {
    tem_elevacao?: boolean;
    estacoes_afetadas?: IneaMacaeOstrasStationRow[];
  };
  estacoes_rio_das_ostras?: IneaMacaeOstrasStationRow[];
  todas_estacoes?: IneaMacaeOstrasStationRow[];
}

export interface AcumuladosDataset {
  atualizacao: string;
  total_estacoes?: number;
  total_pluviometricas?: number;
  total_hidrologicas?: number;
  resumo: {
    total_estacoes?: number;
    estacoes_online?: number;
    maior_acumulado_24h: number;
    maior_estacao_nome: string;
    media_chuva_24h: number;
    status_rede?: string;
    rio_jundia_cota?: string;
    rio_jundia_status?: string;
    rio_jundia_pct?: number;
    rio_jundia_tendencia?: string;
    uv_atual?: number;
  };
  estacao_rio_jundia: RioJundiaData;
  estacoes_pluviometricas?: EstacaoPluvio[];
  uv_tempo_real?: UvTempoReal;
  portais_oficiais?: {
    cemaden_mapa?: string;
    alerta_cheias_portal?: string;
  };
  estacoes: EstacaoPluvio[];
}

export interface BoletimTurnoRow {
  turno_label?: string;
  periodo?: string;
  icone?: string;
  condicao_resumo?: string;
  chuva_mm_est?: string;
  chuva_prob_pct?: number;
  temp_c?: number;
  vento_dir?: string;
  vento_vel_kmh?: number;
  rajada_max_kmh?: number;
  modelos_consenso?: string;
  data_iso: string;
  turno_id?: string;
  turno?: string;
  dia_semana?: string;
  rotulo_eixo?: string;
  temp_min?: number;
  temp_max?: number;
  temp_media?: number;
  sensacao_termica?: number;
  umid_min?: number;
  umid_max?: number;
  pressao_hpa?: number;
  vento_vel_min?: number;
  vento_vel_max?: number;
  vento_vel_media?: number;
  rajada_max?: number;
  chuva_media?: number;
  chuva_max?: number;
  taxa_horaria_max?: number;
  taxa_horaria_txt?: string;
  alerta_tempestade?: string | null;
  chuva_faixa_turno?: string;
  chuva_prob?: number;
  mar_ondas?: string;
  mar_condicao?: string;
  indice_uv?: number;
  agua_precipitavel_mm?: number;
  tempo_desc?: string;
  tempo_icone?: string;
}

export interface BoletimMetadata {
  emissao: string;
  emissao_iso?: string;
  generation_epoch_ms?: number;
  periodo: string;
  autor: string;
  turno_vigente_indice: number;
  astronomia?: {
    nascer_sol?: string;
    por_sol?: string;
    fase_lua?: string;
    iluminacao_lua?: number;
    visibilidade_lua?: string;
  };
  inspecao_minuciosa_tempo_severo?: {
    hoje_inspecao?: any;
    dias_inspecionados?: any[];
  };
  [key: string]: any;
}

export interface InmetAviso {
  id: string;
  aviso_id?: string;
  severidade: 'Amarelo' | 'Laranja' | 'Vermelho' | string;
  tipo: string;
  titulo?: string;
  descricao: string;
  cor_nome?: string;
  cor_badge?: string;
  cor_hex?: string;
  eh_direto_ostras?: boolean;
  inicio: string;
  fim: string;
  inicio_formatado?: string;
  fim_formatado?: string;
  data_inicio?: string;
  hora_inicio?: string;
  data_fim?: string;
  hora_fim?: string;
  estados?: string;
  municipios?: string;
  riscos?: string[];
  instrucoes?: string[];
}

export interface MarinhaAvisoItem {
  numero: string;
  tipo: string;
  area_grupo?: string;
  areas_abrangidas?: string[];
  area: string;
  eh_area_delta?: boolean;
  forca?: string;
  rajadas?: string;
  mar_ondas?: string;
  ondas?: string;
  emissao?: string | null;
  inicio_utc?: string;
  fim_utc?: string;
  inicio_br?: string;
  fim_br?: string;
  status_vigencia?: string;
  periodo?: string;
  validade?: string;
  restricao?: string;
  texto?: string;
  fonte_url?: string;
  // Compatibilidade legada
  vigencia?: string;
  descricao?: string;
  severidade?: string;
}

export interface MarinhaAvisos {
  aviso_ativo?: boolean;
  numero?: string | null;
  tipo?: string;
  area: string;
  forca?: string;
  rajadas?: string;
  inicio_utc?: string | null;
  fim_utc?: string | null;
  inicio?: string | null;
  fim?: string | null;
  inicio_formatado?: string | null;
  fim_formatado?: string | null;
  emissao?: string | null;
  validade?: string;
  mar_ondas?: string;
  restricao?: string;
  atualizacao?: string;
  atualizacao_brt?: string;
  atualizacao_utc?: string;
  fonte_url?: string;
  total_avisos_brasil?: number;
  status?: string;
  avisos_ativos: MarinhaAvisoItem[];
  todos_avisos?: MarinhaAvisoItem[];
  cartas_sinoticas_resumo?: {
    disponivel?: boolean;
    total_cartas?: number;
    portal_url?: string;
    portal_status?: string;
    responsavel?: string;
    fonte_cartas?: string;
    portal_bloqueado_cloudflare?: boolean;
    ciclos_esperados_utc?: string[];
    carta_atual_arquivo?: string;
    carta_atual_horario?: string;
    carta_atual_emitida_utc?: string;
    idade_horas?: number | null;
    desatualizada?: boolean;
    desatualizada_24h?: boolean;
    frente_fria_recente_rj_delta?: boolean;
    fonte_observada?: string;
    frente_fria_ativa_rj_delta?: boolean;
    frente_fria_no_sudeste?: boolean;
    frente_fria_dist_atual_km?: number | null;
    frente_fria_dist_anterior_km?: number | null;
    evolucao_sinotica?: string;
  };
  cartas_sinoticas?: Array<{
    data_carta?: string;
    fonte?: string;
    responsavel?: string;
    imagem_local?: string;
    hora_utc?: string;
    emitida_em_utc?: string;
    portal_url?: string;
    arquivo?: string;
    mais_recente?: boolean;
    analise?: {
      dimensoes?: string;
      frente_fria_pixels_se?: number;
      frente_fria_pixels_rj_delta?: number;
      frente_fria_dist_rj_km?: number | null;
      frente_fria_na_area_delta?: boolean;
      frente_fria_no_sudeste?: boolean;
      frente_fria_alcance_lat?: number | null;
      frente_fria_alcance_lon?: number | null;
      classificacao_sinotica?: string;
      resumo_tecnico?: string;
      descricao_oficial?: string;
      responsavel?: string;
      fonte_carta?: string;
      cavado_litoral_rj?: boolean;
    };
    horario: string;
    url: string;
  }>;
  cartas_sinoticas_chm?: ChmCartasDataset;
  comparativo_sinotico_inmet_chm?: ComparativoSinoticoInmetChm;
}

export interface PraiaCondicao {
  praia: string;
  balneabilidade?: 'Propria' | 'Impropria' | string;
  mar_condicao?: string;
  altura_onda_m?: number;
  periodo_onda_s?: number;
  direcao_onda?: string;
  vento_praia?: string;
  uv_max?: number;
}

export interface OrlaDiaCondicao {
  estado: string;
  ondas: string;
  badge: string;
  detalhe: string;
  lo_m?: number;
  hi_m?: number;
  periodo_s?: number;
  direcao?: string;
}

export interface OrlaPraiaCondicao {
  nome: string;
  tipo_orla: string;
  perfil: string;
  grupo?: 'abrigada' | 'oceanica' | 'semicerrada' | 'foz' | string;
  dias: Record<string, OrlaDiaCondicao>;
}

export interface OrlaDataset {
  atualizacao: string;
  possui_previsao_por_dia?: boolean;
  fonte_ondas_diarias?: string;
  status_geral?: string;
  badge?: string;
  badge_tipo?: string;
  aviso_ativo?: boolean;
  aviso_numero?: string | null;
  aviso_tipo?: string;
  mar_ondas?: string;
  resumo_dias?: Record<
    string,
    {
      abrigadas_ondas: string;
      oceanicas_ondas: string;
      swell_offshore_m?: number | null;
      direcao_predominante?: string | null;
      periodo_s?: number | null;
    }
  >;
  fonte_marinha?: string;
  fonte_balneabilidade?: string;
  nota_rodape?: string;
  dias_rotulos?: Array<{
    key: string;
    rotulo: string;
    data_iso: string;
    data_br: string;
    dia_semana: string;
  }>;
  praias_condicoes?: OrlaPraiaCondicao[];
  praias: PraiaCondicao[];
  boletim_ondas?: {
    altura_significativa_m: number;
    direcao_primaria: string;
    periodo_pico_s: number;
    temperatura_agua_c: number;
  };
}

export interface BalneabilidadeSerieItem {
  data_iso: string;
  data_br: string;
  status: 'PRÓPRIA' | 'IMPRÓPRIA' | string;
}

export interface BalneabilidadePonto {
  praia: string;
  codigo?: string;
  codigo_seirhi?: string;
  localizacao?: string;
  status: 'PRÓPRIA' | 'IMPRÓPRIA' | 'Propria' | 'Impropria' | string;
  badge?: 'success' | 'danger' | string;
  tipo?: 'praia' | 'foz' | 'lagoa' | string;
  data_coleta_iso?: string;
  data_coleta_br?: string;
  motivo?: string | null;
  enterococos_label?: string;
  categoria_anual?: string | null;
  ano_qualificacao?: string | null;
  pbp_anual_pct?: number | null;
  ano_pbp?: string | null;
  ano_corrente?: string | null;
  ano_corrente_total_boletins?: number | null;
  ano_corrente_proprios?: number | null;
  pct_proprios_ano_corrente?: number | null;
  tendencia_recente?: string | null;
  tendencia_label?: string | null;
  ultimas_5_coletas?: BalneabilidadeSerieItem[];
}

export interface BalneabilidadeColetaStatus {
  status: string;
  atualizado_ok: boolean;
  rota?: string;
  ultima_tentativa_utc?: string;
  ultima_tentativa_brt?: string;
  erro?: string | null;
  ultimo_boletim_bom_br?: string | null;
  idade_boletim_dias?: number | null;
}

export interface BalneabilidadeDataset {
  orgao?: string;
  sistema?: string;
  norma_tecnica?: string;
  url_pagina_municipio?: string;
  url_portal_inea?: string;
  url_portal_estadual?: string;
  url_fonte?: string;
  url_boletim_pdf?: string;
  url_boletim_municipio_pdf?: string;
  url_boletim_estadual_pdf?: string;
  url_historico_ano_pdf?: string;
  url_qualificacao_anual_pdf?: string;
  url_pbp_pdf?: string;
  url_mapa_pontos_inea?: string;
  mapa_pontos_local?: string | null;
  mapa_pontos_credito?: string;
  url_seirhi?: string;
  boletim_numero?: number | string | null;
  pagina_boletim_pdf?: number;
  data_amostragem?: string;
  data_coleta_iso?: string;
  data_coleta_br?: string;
  data_boletim?: string;
  data_boletim_curta?: string;
  idade_boletim_dias?: number | null;
  total_pontos?: number;
  total_proprias?: number;
  total_improprias?: number;
  percentual_proprias?: number;
  criterio_conama?: string;
  observacao_tecnica?: string;
  qualificacao_anual_resumo?: {
    ano_referencia?: string | null;
    url_pdf?: string | null;
    criterios_oficiais?: Record<string, string>;
    por_praia_ultimo_ano?: Record<string, string>;
  };
  pbp_resumo?: {
    ano_referencia?: string | null;
    url_pdf?: string | null;
    observacao_oficial?: string | null;
    criterio?: string | null;
    por_praia_ultimo_ano?: Record<string, number>;
  };
  historico_links_por_ano?: Record<string, string>;
  coleta_status?: BalneabilidadeColetaStatus;
  portal_conectado?: boolean;
  seirhi_conectado?: boolean;
  powerbi_conectado?: boolean;
  atualizado_em?: string;
  ultima_sincronizacao_utc?: string;
  ultima_sincronizacao_brt?: string;
  pontos: BalneabilidadePonto[];
}

export interface BalneabilidadeHistoricoAnoResumo {
  ano: string;
  url_pdf?: string;
  total_campanhas: number;
  primeira_data_iso?: string | null;
  ultima_data_iso?: string | null;
  resumo_por_ponto: Record<
    string,
    {
      total_boletins: number;
      proprias: number;
      improprias: number;
      percentual_proprios: number | null;
    }
  >;
}

export interface BalneabilidadeHistoricoDataset {
  fonte?: string;
  url_pagina_municipio?: string;
  atualizado_utc?: string;
  atualizado_brt?: string;
  boletim_vigente?: {
    numero?: string | null;
    data_iso?: string | null;
    data_br?: string | null;
    idade_dias?: number | null;
    url_pdf?: string | null;
  };
  links_historicos_disponiveis?: Record<string, string>;
  ano_corrente?: BalneabilidadeHistoricoAnoResumo & {
    datas_iso?: string[];
    series_por_ponto?: Record<string, BalneabilidadeSerieItem[]>;
  };
  anos_resumo?: Record<string, BalneabilidadeHistoricoAnoResumo>;
  qualificacao_anual?: {
    ano_referencia?: string | null;
    anos_disponiveis?: string[];
    url_pdf?: string | null;
    criterios_oficiais?: Record<string, string>;
    por_praia?: Record<string, Record<string, string>>;
  };
  pbp?: {
    ano_referencia?: string | null;
    url_pdf?: string | null;
    observacao_oficial?: string | null;
    criterio?: string | null;
    por_praia?: Record<string, Record<string, number>>;
  };
  mapa_pontos?: {
    url_oficial?: string | null;
    local?: string | null;
    credito?: string | null;
  };
}

export interface TabuaMaresEvento {
  tipo: 'PREAMAR' | 'BAIXA-MAR' | string;
  hora: string;
  altura: number;
  rotulo?: string;
}

export interface TabuaMaresDia {
  data_iso: string;
  data_br: string;
  dia_semana: string;
  eventos: TabuaMaresEvento[];
}

export interface TabuaMares {
  estacao?: string;
  id_estacao_chm?: number;
  latitude?: string;
  longitude?: string;
  fuso?: string;
  orgao_oficial?: string;
  url_oficial?: string;
  url_avisos?: string;
  atualizado_em?: string;
  proxima_mare?: TabuaMaresEvento | null;
  dias?: TabuaMaresDia[];
  porto?: string;
  data?: string;
  mares?: Array<{
    hora: string;
    altura_m: number;
    tipo: string;
  }>;
}

export interface HistoricoDiaEstacao {
  nome: string;
  chuva_mm: number;
  rajada_max_kmh?: number;
  vento_max_kmh?: number;
  ativa?: boolean;
}

export interface HistoricoResumoDiario {
  data_iso: string;
  data_br?: string;
  dia?: number;
  mes_num?: number;
  mes_nome?: string;
  ano?: number;
  horas_registradas?: number;
  horas_com_chuva?: number;
  chuva_total_media_mm?: number;
  chuva_maior_estacao_mm?: number;
  chuva_maior_estacao_nome?: string;
  chuva_pico_hora_mm?: number;
  chuva_pico_horario?: string;
  estacoes_totais_dia?: Record<string, HistoricoDiaEstacao>;
  vento_vel_media_kmh?: number;
  vento_vel_max_kmh?: number;
  vento_vel_max_horario?: string;
  vento_vel_max_estacao?: string;
  vento_dir_predominante?: string;
  giro_quadrante_sul?: boolean;
  vento_rajada_max_kmh?: number;
  vento_rajada_max_horario?: string;
  vento_rajada_max_estacao?: string;
  temp_min_c?: number;
  temp_max_c?: number;
  umidade_media_pct?: number;
  pressao_min_hpa?: number;
  pressao_max_hpa?: number;
  pressao_media_hpa?: number;
  sistema_atuante_dia?: string;
  categoria_sistema?: string;
  caracteristicas_dia?: string;
  media_mm?: number;
  maior_mm?: number;
  estacao_maior?: string;
}

export interface HistoricoResumoMensal {
  ano_mes: string;
  ano?: number;
  mes_num?: number;
  mes_nome?: string;
  rotulo_mes: string;
  dias_registrados?: number;
  dias_com_chuva: number;
  chuva_total_media_mm: number;
  chuva_maior_estacao_mm: number;
  chuva_maior_estacao_nome: string;
  estacoes_totais_mes?: Record<string, number>;
  dia_mais_chuvoso?: string;
  vento_vel_media_kmh?: number;
  vento_vel_max_kmh?: number;
  vento_dir_predominante?: string;
  vento_rajada_max_kmh?: number;
  vento_rajada_max_detalhe?: string;
  temp_min_c?: number;
  temp_max_c?: number;
  sistema_atuante_mes?: string;
  caracteristicas_mes?: string;
  chuva_total_mm?: number;
  maior_chuva_dia_mm?: number;
  estacao_mais_chuvosa?: string;
}

export interface HistoricoEstacoesDataset {
  ano?: number;
  atualizacao?: string;
  atualizacao_iso?: string;
  periodo_inicio?: string;
  periodo_fim?: string;
  total_dias?: number;
  total_horas?: number;
  estacoes_monitoradas?: Array<{ id: string; nome: string; bairro?: string; tipo?: string }>;
  arquivos_planilha?: string[];
  resumo_mensal: HistoricoResumoMensal[];
  resumo_diario: HistoricoResumoDiario[];
  registros_horarios?: any[];
}

export interface GlobalNwpDataset {
  daily?: {
    time?: string[];
    precipitation_sum_ecmwf_ifs?: Array<number | null>;
    precipitation_probability_max_ecmwf_ifs?: Array<number | null>;
    precipitation_sum_gfs_seamless?: Array<number | null>;
    precipitation_probability_max_gfs_seamless?: Array<number | null>;
    precipitation_sum_icon_global?: Array<number | null>;
    precipitation_probability_max_icon_global?: Array<number | null>;
    wind_speed_10m_max_ecmwf_ifs?: Array<number | null>;
    wind_gusts_10m_max_ecmwf_ifs?: Array<number | null>;
    wind_speed_10m_max_gfs_seamless?: Array<number | null>;
    wind_gusts_10m_max_gfs_seamless?: Array<number | null>;
    wind_speed_10m_max_icon_global?: Array<number | null>;
    wind_gusts_10m_max_icon_global?: Array<number | null>;
  };
  hourly?: {
    time?: string[];
    precipitation_ecmwf_ifs?: Array<number | null>;
    precipitation_gfs_seamless?: Array<number | null>;
    precipitation_icon_global?: Array<number | null>;
    wind_speed_10m_ecmwf_ifs?: Array<number | null>;
    wind_gusts_10m_ecmwf_ifs?: Array<number | null>;
    wind_direction_10m_ecmwf_ifs?: Array<number | null>;
    wind_speed_10m_gfs_seamless?: Array<number | null>;
    wind_gusts_10m_gfs_seamless?: Array<number | null>;
    wind_direction_10m_gfs_seamless?: Array<number | null>;
    wind_speed_10m_icon_global?: Array<number | null>;
    wind_gusts_10m_icon_global?: Array<number | null>;
    wind_direction_10m_icon_global?: Array<number | null>;
    temperature_2m_ecmwf_ifs?: Array<number | null>;
    apparent_temperature_ecmwf_ifs?: Array<number | null>;
    temperature_2m_gfs_seamless?: Array<number | null>;
    apparent_temperature_gfs_seamless?: Array<number | null>;
    temperature_2m_icon_global?: Array<number | null>;
    apparent_temperature_icon_global?: Array<number | null>;
  };
}

export interface DailyImageCard {
  id: string;
  categoria:
    | 'diario'
    | 'inmet'
    | 'marinha'
    | 'acumulados'
    | 'vento'
    | 'carta_sinotica'
    | 'calor'
    | 'balneabilidade'
    | 'semanal'
    | 'tecnico_semanal'
    | 'estacao'
    | 'nota_tecnica'
    | 'destaques_mes'
    | 'mensal'
    | 'institucional'
    | string;
  grupo?:
    | 'diario_06_18'
    | 'semanal_domingo'
    | 'balneabilidade'
    | 'mudanca_estacao'
    | 'notas_tecnicas_inmet'
    | 'mensal_elnino'
    | 'destaques_mensais'
    | 'institucionais'
    | string;
  formato?: 'story' | 'post' | 'cartao' | string;
  titulo: string;
  subtitulo?: string;
  fonte?: string;
  severidade?: string;
  aviso_codigo?: string;
  download_filename: string;
  data_br?: string;
  dia_semana?: string;
  data_iso?: string;
  largura: number;
  altura: number;
  tamanho_bytes?: number;
  thumb_rel?: string;
  thumb_bytes?: number;
  texto_resumo?: string;
  paragrafos?: string[];
  arquivo_rel: string;
}

export interface DailyImagesDataset {
  versao: number;
  slot_key: string;
  turno: 'manha' | 'noite' | string;
  turno_titulo: string;
  horario_programado: string;
  proxima_atualizacao_label: string;
  atualizado_em_brt: string;
  atualizado_em_utc: string;
  boletim_emissao?: string;
  data_alvo_iso: string;
  data_alvo_br: string;
  dia_semana?: string;
  formato_padrao: string;
  total_imagens: number;
  grupos_chaves?: Record<string, string>;
  status_fontes?: {
    diario_gerado?: boolean;
    inmet_ativos?: number;
    marinha_delta_ativos?: number;
    carta_sinotica_gerada?: boolean;
    acumulados_gerado?: boolean;
    vento_forte_ativo?: boolean;
    sensacao_termica_alerta?: boolean;
    semanal_gerado?: boolean;
    balneabilidade_boletim?: string;
    carta_sinotica_ref?: string;
    carta_sinotica_fonte?: string;
    carta_sinotica_bloqueada_cf?: boolean;
    carta_sinotica_desatualizada?: boolean;
    carta_sinotica_emitida_utc?: string;
  };
  cards: DailyImageCard[];
  _assetBaseUrl?: string;
}

export interface OpenMeteoData {
  current?: {
    time: string;
    temperature_2m: number;
    relative_humidity_2m: number;
    apparent_temperature: number;
    precipitation?: number;
    weather_code: number;
    surface_pressure: number;
    wind_speed_10m: number;
    wind_direction_10m: number;
    wind_gusts_10m: number;
  };
  hourly?: {
    time: string[];
    temperature_2m: number[];
    precipitation_probability?: number[];
    precipitation?: number[];
    surface_pressure: number[];
    relative_humidity_2m: number[];
    wind_speed_10m: number[];
    wind_direction_10m: number[];
    apparent_temperature?: number[];
    wind_gusts_10m?: number[];
  };
  daily?: {
    time: string[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_sum?: number[];
    precipitation_probability_max?: number[];
    wind_speed_10m_max: number[];
    uv_index_max: number[];
  };
}

async function fetchJsonSafe<T>(url: string, timeoutMs = 8000): Promise<T | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { cache: 'no-store', signal: controller.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch (e) {
    console.warn(`Falha ao carregar ${url}:`, e);
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

const RAW_REPO_DATA_BASE =
  'https://raw.githubusercontent.com/deborapessanha94-netizen/tempo-rio-das-ostras/main';

function parseIsoMs(val?: string | null): number {
  return parseTimestampBrtOrUtcMs(val);
}

async function fetchLatestRepoJson<T>(
  relPath: string,
  getFreshnessMs: (item: T) => number,
  timeoutMs = 8000
): Promise<T | null> {
  const ts = Date.now();
  const [localRes, rawRes] = await Promise.all([
    fetchJsonSafe<T>(`${SITE_BASE}/${relPath}?t=${ts}`, timeoutMs),
    fetchJsonSafe<T>(`${RAW_REPO_DATA_BASE}/${relPath}?t=${ts}`, timeoutMs),
  ]);
  if (localRes && rawRes) {
    return getFreshnessMs(rawRes) > getFreshnessMs(localRes) ? rawRes : localRes;
  }
  return rawRes || localRes;
}

export async function fetchMarinhaAvisosLive(): Promise<MarinhaAvisos | null> {
  return fetchLatestRepoJson<MarinhaAvisos>('data/marinha_avisos.json', (item) => {
    const ms = parseIsoMs(item.atualizacao_utc);
    if (ms > 0) return ms;
    return item.todos_avisos?.length || item.avisos_ativos?.length ? 1 : 0;
  });
}

export async function fetchInmetAvisosLive(): Promise<InmetAviso[] | null> {
  const ts = Date.now();
  const liveRaw = await fetchJsonSafe<{ hoje?: any[]; futuro?: any[] }>(
    `https://apiprevmet3.inmet.gov.br/avisos/ativos?t=${ts}`,
    5000
  );
  const normalized = normalizeLiveInmetAlerts(liveRaw);
  if (normalized !== null) return normalized;

  const [rawRes, localRes] = await Promise.all([
    fetchJsonSafe<InmetAviso[]>(`${RAW_REPO_DATA_BASE}/data/inmet_avisos.json?t=${ts}`),
    fetchJsonSafe<InmetAviso[]>(`${SITE_BASE}/data/inmet_avisos.json?t=${ts}`),
  ]);
  return rawRes || localRes;
}

function parseBrOrIsoMs(val?: string | null): number {
  return parseTimestampBrtOrUtcMs(val);
}

export async function fetchBoletimMetaLive(): Promise<BoletimMetadata | null> {
  return fetchLatestRepoJson<BoletimMetadata>('data/boletim_metadata.json', (item) =>
    Number(item.generation_epoch_ms || parseIsoMs(item.emissao_iso) || 0)
  );
}

export async function fetchImagensDiariasLive(): Promise<DailyImagesDataset | null> {
  const ts = Date.now();
  const [localRes, rawRes] = await Promise.all([
    fetchJsonSafe<DailyImagesDataset>(`${SITE_BASE}/data/imagens_diarias.json?t=${ts}`),
    fetchJsonSafe<DailyImagesDataset>(`${RAW_REPO_DATA_BASE}/data/imagens_diarias.json?t=${ts}`),
  ]);
  if (localRes && rawRes) {
    const rawNewer = parseIsoMs(rawRes.atualizado_em_utc) > parseIsoMs(localRes.atualizado_em_utc);
    return rawNewer
      ? { ...rawRes, _assetBaseUrl: RAW_REPO_DATA_BASE }
      : { ...localRes, _assetBaseUrl: SITE_BASE };
  }
  if (rawRes) return { ...rawRes, _assetBaseUrl: RAW_REPO_DATA_BASE };
  if (localRes) return { ...localRes, _assetBaseUrl: SITE_BASE };
  return null;
}

export async function fetchHistoricoLive(): Promise<HistoricoEstacoesDataset | null> {
  return fetchLatestRepoJson<HistoricoEstacoesDataset>(
    'data/historico_estacoes.json',
    (item) => parseIsoMs(item.atualizacao_iso || item.atualizacao),
    25000
  );
}

export async function fetchBasinRiversLive(): Promise<{
  ineaCheias: IneaCheiasStation[] | null;
  ineaMacaeOstras: IneaMacaeOstrasDataset | null;
}> {
  const getCheiasFreshnessMs = (arr: IneaCheiasStation[]) => {
    if (!Array.isArray(arr) || arr.length === 0) return 0;
    const latest = Math.max(...arr.map((s) => parseBrOrIsoMs(s.ultima_leitura)));
    return arr.length > 1 ? latest + 6 * 3600 * 1000 : latest;
  };
  const [ineaCheias, ineaMacaeOstras] = await Promise.all([
    fetchLatestRepoJson<IneaCheiasStation[]>('data/inea_cheias.json', getCheiasFreshnessMs),
    fetchLatestRepoJson<IneaMacaeOstrasDataset>('data/inea_macae_ostras.json', (item) =>
      Math.max(
        parseBrOrIsoMs(item.atualizacao),
        ...((item.todas_estacoes || []).map((s) => parseBrOrIsoMs(s.leitura)))
      )
    ),
  ]);
  return { ineaCheias, ineaMacaeOstras };
}

const SWR_CACHE_KEY = 'meteo_ostras_swr_snapshot_v1';

export function readCachedSiteSnapshot(): Record<string, any> | null {
  try {
    const raw = window.localStorage.getItem(SWR_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    // Ignora cache muito antigo (> 12h) apenas na leitura inicial? Não: mantém para paint imediato e SWR atualiza logo em seguida.
    return parsed.data || null;
  } catch {
    return null;
  }
}

export function writeCachedSiteSnapshot(payload: Record<string, any>): void {
  try {
    const compactHistorico = payload.historico
      ? {
          ano: payload.historico.ano,
          atualizacao: payload.historico.atualizacao,
          atualizacao_iso: payload.historico.atualizacao_iso,
          resumo_mensal: payload.historico.resumo_mensal,
          resumo_diario: Array.isArray(payload.historico.resumo_diario)
            ? payload.historico.resumo_diario.slice(-31)
            : [],
        }
      : null;
    const compactMeta = payload.boletimMeta
      ? {
          ...payload.boletimMeta,
          vime_inmet: undefined,
        }
      : null;
    const compactWind = payload.windRose
      ? {
          ...payload.windRose,
          serie_diaria: Array.isArray(payload.windRose.serie_diaria)
            ? payload.windRose.serie_diaria.slice(-14)
            : [],
        }
      : null;
    const compactOpenMeteo = payload.openMeteo
      ? {
          current: payload.openMeteo.current,
          daily: payload.openMeteo.daily,
          hourly: payload.openMeteo.hourly
            ? {
                time: payload.openMeteo.hourly.time?.slice(0, 48) || [],
                temperature_2m: payload.openMeteo.hourly.temperature_2m?.slice(0, 48) || [],
                precipitation_probability: payload.openMeteo.hourly.precipitation_probability?.slice(0, 48) || [],
                precipitation: payload.openMeteo.hourly.precipitation?.slice(0, 48) || [],
                surface_pressure: payload.openMeteo.hourly.surface_pressure?.slice(0, 48) || [],
                relative_humidity_2m: payload.openMeteo.hourly.relative_humidity_2m?.slice(0, 48) || [],
                wind_speed_10m: payload.openMeteo.hourly.wind_speed_10m?.slice(0, 48) || [],
                wind_direction_10m: payload.openMeteo.hourly.wind_direction_10m?.slice(0, 48) || [],
                apparent_temperature: payload.openMeteo.hourly.apparent_temperature?.slice(0, 48) || [],
                wind_gusts_10m: payload.openMeteo.hourly.wind_gusts_10m?.slice(0, 48) || [],
              }
            : undefined,
        }
      : null;
    const toStore = {
      savedAt: Date.now(),
      data: {
        ...payload,
        boletimOficial: Array.isArray(payload.boletimOficial) ? payload.boletimOficial.slice(0, 16) : [],
        boletimMeta: compactMeta,
        windRose: compactWind,
        openMeteo: compactOpenMeteo,
        historico: compactHistorico,
      },
    };
    window.localStorage.setItem(SWR_CACHE_KEY, JSON.stringify(toStore));
  } catch {
    // quota excedida ou modo privado — ignora silenciosamente
  }
}

export async function loadAllLiveSiteData(
  options: { forceFullHistory?: boolean; onFastBaseReady?: (partial: Record<string, any>) => void } = {}
) {
  const ts = Date.now();
  const getAccFreshnessMs = (item: AcumuladosDataset) =>
    Math.max(
      parseIsoMs(item.atualizacao),
      parseBrOrIsoMs(item.atualizacao),
      parseBrOrIsoMs(item.estacao_rio_jundia?.ultima_leitura)
    );

  // Dispara carga rápida local (<200ms) dos JSONs estáticos essenciais antes de esperar APIs externas/histórico grande
  let fastDispatched = false;
  if (typeof options.onFastBaseReady === 'function') {
    Promise.all([
      fetchJsonSafe<AcumuladosDataset>(`${SITE_BASE}/data/acumulados_estacoes.json?t=${ts}`, 2500),
      fetchJsonSafe<BoletimMetadata>(`${SITE_BASE}/data/boletim_metadata.json?t=${ts}`, 2500),
      fetchJsonSafe<BoletimTurnoRow[]>(`${SITE_BASE}/data/boletim_oficial.json?t=${ts}`, 2500),
      fetchJsonSafe<OrlaDataset>(`${SITE_BASE}/data/orla_condicoes.json?t=${ts}`, 2500),
      fetchJsonSafe<MarinhaAvisos>(`${SITE_BASE}/data/marinha_avisos.json?t=${ts}`, 2500),
      fetchJsonSafe<InmetAviso[]>(`${SITE_BASE}/data/inmet_avisos.json?t=${ts}`, 2500),
      fetchJsonSafe<TabuaMares>(`${SITE_BASE}/data/tabua_mares.json?t=${ts}`, 2500),
      fetchJsonSafe<BalneabilidadeDataset>(`${SITE_BASE}/data/balneabilidade.json?t=${ts}`, 2500),
      fetchJsonSafe<HeatIndicesDataset>(`${SITE_BASE}/data/heat_indices.json?t=${ts}`, 2500),
      fetchJsonSafe<WindRoseDataset>(`${SITE_BASE}/data/wind_rose.json?t=${ts}`, 2500),
    ]).then(([fAcc, fMeta, fOfic, fOrla, fMar, fInm, fMare, fBaln, fHeat, fWind]) => {
      if (fastDispatched) return;
      fastDispatched = true;
      if (fAcc || fMeta || fOrla) {
        options.onFastBaseReady?.({
          acumulados: fAcc,
          boletimMeta: fMeta,
          boletimOficial: fOfic,
          orla: fOrla,
          marinhaAvisos: fMar,
          inmetAvisos: fInm,
          tabuaMares: fMare,
          balneabilidade: fBaln,
          heatIndices: fHeat,
          windRose: fWind,
        });
      }
    }).catch(() => {});
  }

  const acumuladosLivePromise = fetchLatestRepoJson<AcumuladosDataset>(
    'data/acumulados_estacoes.json',
    getAccFreshnessMs
  ).then(async (base) => {
    try {
      const live = await enrichAcumuladosWithLiveTelemetry(base, {
        quickOnly: false,
        forceFullHistory: Boolean(options.forceFullHistory),
      });
      return live || base;
    } catch {
      return base;
    }
  });

  const metaAndOficialPromise = (async () => {
    const [localMeta, rawMeta, localOficial, rawOficial] = await Promise.all([
      fetchJsonSafe<BoletimMetadata>(`${SITE_BASE}/data/boletim_metadata.json?t=${ts}`),
      fetchJsonSafe<BoletimMetadata>(`${RAW_REPO_DATA_BASE}/data/boletim_metadata.json?t=${ts}`),
      fetchJsonSafe<BoletimTurnoRow[]>(`${SITE_BASE}/data/boletim_oficial.json?t=${ts}`),
      fetchJsonSafe<BoletimTurnoRow[]>(`${RAW_REPO_DATA_BASE}/data/boletim_oficial.json?t=${ts}`),
    ]);
    const getMetaMs = (m: BoletimMetadata | null) =>
      m ? Number(m.generation_epoch_ms || parseIsoMs(m.emissao_iso) || 0) : 0;
    const useRaw = rawMeta !== null && (localMeta === null || getMetaMs(rawMeta) > getMetaMs(localMeta));
    return {
      boletimMeta: useRaw ? rawMeta : localMeta,
      boletimOficial: useRaw ? (rawOficial || localOficial) : (localOficial || rawOficial),
    };
  })();

  const [
    acumulados,
    metaOficial,
    basinRivers,
    inmetAvisosFile,
    marinhaAvisos,
    orla,
    balneabilidade,
    tabuaMares,
    historico,
    heatIndices,
    windRose,
    imagensDiarias,
    openMeteo,
    liveGlobalNwp,
    liveInmetForecastPayload,
    liveInmetAvisosRaw,
    liveCptecHoje,
    liveCptecNext,
  ] = await Promise.all([
    acumuladosLivePromise,
    metaAndOficialPromise,
    fetchBasinRiversLive(),
    fetchJsonSafe<InmetAviso[]>(`${RAW_REPO_DATA_BASE}/data/inmet_avisos.json?t=${ts}`).then(
      (raw) => raw || fetchJsonSafe<InmetAviso[]>(`${SITE_BASE}/data/inmet_avisos.json?t=${ts}`)
    ),
    fetchMarinhaAvisosLive(),
    fetchLatestRepoJson<OrlaDataset>('data/orla_condicoes.json', (item) =>
      parseIsoMs(item.atualizacao)
    ),
    fetchLatestRepoJson<BalneabilidadeDataset>('data/balneabilidade.json', (item) =>
      Math.max(parseIsoMs(item.atualizado_em), parseIsoMs(item.data_coleta_iso || item.data_boletim))
    ),
    fetchLatestRepoJson<TabuaMares>('data/tabua_mares.json', (item) =>
      parseIsoMs(item.atualizado_em || item.data)
    ),
    fetchHistoricoLive(),
    fetchLatestRepoJson<HeatIndicesDataset>('data/heat_indices.json', (item) =>
      parseIsoMs(item.atualizacao_iso)
    ),
    fetchLatestRepoJson<WindRoseDataset>('data/wind_rose.json', (item) =>
      parseIsoMs(item.atualizacao_iso)
    ),
    fetchImagensDiariasLive(),
    fetchJsonSafe<OpenMeteoData>(
      'https://api.open-meteo.com/v1/forecast?latitude=-22.5269&longitude=-41.945&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,surface_pressure,wind_speed_10m,wind_direction_10m,wind_gusts_10m&hourly=temperature_2m,apparent_temperature,surface_pressure,relative_humidity_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m&daily=temperature_2m_max,temperature_2m_min,wind_speed_10m_max,uv_index_max&timezone=America%2FSao_Paulo&forecast_days=8'
    ),
    fetchJsonSafe<GlobalNwpDataset>(
      'https://api.open-meteo.com/v1/forecast?latitude=-22.5269&longitude=-41.945&hourly=precipitation,precipitation_probability,wind_speed_10m,wind_gusts_10m,wind_direction_10m,temperature_2m,apparent_temperature&daily=precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max&forecast_days=8&timezone=America%2FSao_Paulo&models=ecmwf_ifs,gfs_seamless,icon_global',
      5000
    ),
    fetchJsonSafe<Record<string, any>>('https://apiprevmet3.inmet.gov.br/previsao/3304524', 4500),
    fetchJsonSafe<{ hoje?: any[]; futuro?: any[] }>(`https://apiprevmet3.inmet.gov.br/avisos/ativos?t=${ts}`, 4500),
    fetchJsonSafe<Record<string, any>>('https://www.cptec.inpe.br/api/forecast-input?city=Rio%20das%20Ostras,%20RJ', 4500),
    fetchJsonSafe<Array<Record<string, any>>>('https://www.cptec.inpe.br/api/forecast-input-next-days?city=Rio%20das%20Ostras,%20RJ', 4500),
  ]);

  fastDispatched = true;

  const reconciled = reconcileLiveRainConsensus({
    boletimMeta: metaOficial.boletimMeta,
    boletimOficial: metaOficial.boletimOficial,
    acumulados,
    inmetAvisosFile,
    liveInmetForecast: liveInmetForecastPayload?.['3304524'] ?? null,
    liveInmetAvisosRaw,
    liveCptecHoje,
    liveCptecNext,
    liveGlobalNwp,
  });

  // Harmoniza ventos, rajadas, temperatura, sensação e umidade com o consenso oficial do boletim
  const harmonizedOpenMeteo = calibrateOpenMeteoHourlyToBoletim(
    openMeteo,
    reconciled.boletimMeta,
    reconciled.boletimOficial,
    liveGlobalNwp
  );

  const finalResult = {
    acumulados,
    boletimOficial: reconciled.boletimOficial,
    boletimMeta: reconciled.boletimMeta,
    inmetAvisos: reconciled.inmetAvisos,
    ineaCheias: basinRivers.ineaCheias,
    ineaMacaeOstras: basinRivers.ineaMacaeOstras,
    marinhaAvisos,
    orla,
    balneabilidade,
    tabuaMares,
    historico,
    heatIndices,
    windRose,
    imagensDiarias,
    openMeteo: harmonizedOpenMeteo,
  };
  writeCachedSiteSnapshot(finalResult);
  return finalResult;
}

export function degToCompass(deg: number): string {
  const directions = [
    'N', 'NNE', 'NE', 'ENE',
    'E', 'ESE', 'SE', 'SSE',
    'S', 'SSW', 'SW', 'WSW',
    'W', 'WNW', 'NW', 'NNW',
  ];
  const val = Math.round(deg / 22.5);
  return directions[val % 16] || 'N';
}

export function wmoToPtBr(code: number): { desc: string; icon: string } {
  switch (code) {
    case 0:
      return { desc: 'Céu Limpo', icon: 'sun' };
    case 1:
      return { desc: 'Predomínio de Sol', icon: 'sun' };
    case 2:
      return { desc: 'Parcialmente Nublado', icon: 'cloud-sun' };
    case 3:
      return { desc: 'Nublado', icon: 'cloud' };
    case 45:
    case 48:
      return { desc: 'Nevoeiro / Névoa', icon: 'cloud-fog' };
    case 51:
    case 53:
    case 55:
      return { desc: 'Garoa / Chuvisco', icon: 'cloud-drizzle' };
    case 61:
      return { desc: 'Chuva Fraca', icon: 'cloud-rain' };
    case 63:
      return { desc: 'Chuva Moderada', icon: 'cloud-rain' };
    case 65:
      return { desc: 'Chuva Forte', icon: 'cloud-rain' };
    case 80:
    case 81:
    case 82:
      return { desc: 'Pancadas de Chuva', icon: 'cloud-rain' };
    case 95:
      return { desc: 'Trovoada / Tempestade', icon: 'cloud-lightning' };
    case 96:
    case 99:
      return { desc: 'Tempestade com Granizo', icon: 'cloud-lightning' };
    default:
      return { desc: 'Instável', icon: 'cloud-sun' };
  }
}
export interface RindatJanelaMetric {
  id: string;
  layer: string;
  label: string;
  cor_hex: string;
  cobertura_15km_pct: number;
  cobertura_30km_pct: number;
  cobertura_50km_pct: number;
  cobertura_100km_pct: number;
  ativa_15km: boolean;
  ativa_30km: boolean;
  ativa_50km: boolean;
  mais_proximo_km: number | null;
  mais_proximo_dir: string | null;
  mais_proximo_ref: string | null;
}

export interface RindatMunicipioMetric {
  nome: string;
  regiao: string;
  lat: number;
  lon: number;
  dist_ro_km: number;
  direcao_ro: string;
  cobertura_15min_pct: number;
  cobertura_60min_pct: number;
  intensidade: string;
  intensidade_nivel: number;
  status: string;
}

export interface RindatFocoProximo {
  dist_km: number;
  direcao: string;
  azimute: number;
  lat: number;
  lon: number;
  janela: string;
  referencia: string;
}

export interface RindatRaiosDataset {
  fonte: string;
  instituicoes: string[];
  portal_url: string;
  tms_base_url: string;
  timestamp_endpoint: string;
  rindat_atualizacao: string;
  coletado_em_brt: string;
  coletado_em_utc: string;
  online: boolean;
  erro_coleta?: string | null;
  centro_referencia: { nome: string; lat: number; lon: number };
  nivel_risco: 'NORMAL' | 'OBSERVAÇÃO' | 'ATENÇÃO' | 'ALTO' | string;
  nivel_titulo: string;
  nivel_descricao: string;
  tendencia_50km: string;
  intensidade_15km: string;
  intensidade_30km: string;
  intensidade_50km: string;
  intensidade_100km: string;
  resumo_raios: {
    cobertura_15min_15km_pct: number;
    cobertura_15min_30km_pct: number;
    cobertura_15min_50km_pct: number;
    cobertura_15min_100km_pct: number;
    cobertura_60min_15km_pct: number;
    cobertura_60min_30km_pct: number;
    cobertura_60min_50km_pct: number;
    cobertura_60min_100km_pct: number;
  };
  foco_mais_proximo_15min: RindatFocoProximo | null;
  foco_mais_proximo_60min: RindatFocoProximo | null;
  janelas: RindatJanelaMetric[];
  municipios_entorno: RindatMunicipioMetric[];
  tiles_lidos?: number;
  tiles_erro?: number;
  resumo_hoje?: RindatResumoDia;
  historico_hoje?: RindatHistoricoPonto[];
  historico_7d?: RindatResumoDia[];
}

export interface RindatHistoricoPonto {
  data_iso: string;
  data_br: string;
  hora_brt: string;
  rindat_atualizacao: string;
  nivel_risco: string;
  intensidade_15km: string;
  intensidade_50km: string;
  cobertura_15min_15km_pct: number;
  cobertura_15min_50km_pct: number;
  cobertura_60min_15km_pct: number;
  cobertura_60min_50km_pct: number;
  mais_proximo_km: number | null;
  mais_proximo_dir: string | null;
  mais_proximo_ref: string | null;
  municipios_ativos_15min?: string[];
}

export interface RindatResumoDia {
  data_iso: string;
  data_br: string;
  teve_atividade_hoje: boolean;
  teve_atividade_municipio_15km: boolean;
  pico_nivel: string;
  pico_intensidade_15km: string;
  pico_intensidade_50km: string;
  pico_cobertura_15km_pct: number;
  hora_pico_15km: string | null;
  pico_cobertura_50km_pct: number;
  hora_pico_50km: string | null;
  menor_distancia_km: number | null;
  menor_distancia_dir: string | null;
  menor_distancia_ref: string | null;
  menor_distancia_hora: string | null;
  primeiro_registro_ativo: string | null;
  ultimo_registro_ativo: string | null;
  total_leituras: number;
  leituras_com_raios: number;
}

export async function fetchRindatRaiosLive(): Promise<RindatRaiosDataset | null> {
  return fetchLatestRepoJson<RindatRaiosDataset>(
    'data/rindat_raios.json',
    (item) => parseIsoMs(item.coletado_em_utc),
    15000
  );
}

export interface InmetSateliteRoiStats {
  cobertura_nuvens_pct?: number | null;
  topo_quente_pct?: number | null;
  topo_morno_pct?: number | null;
  topo_frio_pct?: number | null;
  topo_muito_frio_pct?: number | null;
  topo_extremo_pct?: number | null;
  fracao_topos_frios_pct?: number | null;
  classe_predominante?: string | null;
  brilho_medio_0_255?: number | null;
  umidade_media_troposfera?: string | null;
  disponivel_para_analise?: boolean;
  motivo_indisponivel?: string | null;
  elevacao_solar_graus?: number | null;
}

export interface InmetSateliteQuadrante {
  fracao_topos_frios_pct: number;
  topo_muito_frio_pct: number;
}

export interface InmetSateliteTendencia {
  janela_minutos: number;
  quadros_analisados: number;
  variacao_brilho_local?: number | null;
  variacao_topos_frios_local_pct?: number | null;
  variacao_topos_frios_entorno_pct?: number | null;
  tendencia_topos?: 'esfriando' | 'aquecendo' | 'estavel' | string | null;
}

export interface InmetSateliteSeriePonto {
  horario_utc: string;
  horario_brt: string;
  brilho_local?: number | null;
  cobertura_local_pct?: number | null;
  topos_frios_local_pct?: number | null;
  topos_frios_entorno_pct?: number | null;
}

export interface InmetSateliteParametro {
  sigla: 'TN' | 'IV' | 'VP' | 'VA' | 'VI' | string;
  nome: string;
  banda: string;
  uso: string;
  satelite_produto: string;
  area: string;
  horario_utc?: string | null;
  horario_brt?: string | null;
  idade_minutos?: number | null;
  desatualizado?: boolean;
  caminho_local?: string | null;
  dimensoes_px?: string | null;
  tamanho_bytes?: number | null;
  status_coleta: 'ok' | 'degraded_cache' | 'error' | string;
  via_coleta?: string | null;
  erro?: string | null;
  roi_local?: InmetSateliteRoiStats | null;
  roi_entorno?: InmetSateliteRoiStats | null;
  quadrantes_entorno?: Record<'NO' | 'NE' | 'SO' | 'SE', InmetSateliteQuadrante> | null;
  tendencia?: InmetSateliteTendencia | null;
  serie_tendencia?: InmetSateliteSeriePonto[];
}

export interface InmetSateliteResumoObservacional {
  observacao_atual_valida: boolean;
  aviso_desatualizado?: string | null;
  nebulosidade_local?: string | null;
  cobertura_nuvens_local_pct?: number | null;
  classe_topo_predominante?: string | null;
  calibracao_temperatura?: string | null;
  tendencia_topos_60m?: string | null;
  nucleos_entorno?: string | null;
  quadrante_mais_ativo?: string | null;
  umidade_media_troposfera?: string | null;
  comparacao_modelos_1_3h?: 'confirma' | 'diverge' | 'enfraquece' | 'indisponivel_cache_antigo' | string;
  texto_resumo?: string | null;
  modelo_1_3h_referencia?: {
    vime_chuva_1_3h_mm?: number | null;
    vime_fonte?: string | null;
    boletim_turno_atual?: string | null;
    boletim_turno_chuva_mm?: number | null;
  } | null;
}

export interface InmetSateliteDataset {
  schema_version: number;
  fonte: string;
  credito?: string;
  portal_url?: string;
  api_base?: string;
  area: string;
  area_nome?: string;
  satelite_produto: string;
  status_coleta: 'ok' | 'degraded_cache' | 'error' | string;
  via_coleta?: string | null;
  erro_coleta?: string | null;
  atualizado_em_utc?: string | null;
  atualizado_em_brt?: string | null;
  horario_imagem_utc?: string | null;
  horario_imagem_brt?: string | null;
  idade_minutos?: number | null;
  idade_max_minutos?: number | null;
  desatualizado?: boolean;
  parametros?: Partial<Record<'TN' | 'IV' | 'VP' | 'VA' | 'VI', InmetSateliteParametro>>;
  resumo_observacional?: InmetSateliteResumoObservacional | null;
}

export async function fetchInmetSateliteLive(): Promise<InmetSateliteDataset | null> {
  return fetchLatestRepoJson<InmetSateliteDataset>(
    'data/inmet_satelite.json',
    (item) => parseIsoMs(item.atualizado_em_utc || item.horario_imagem_utc),
    15000
  );
}

export interface DsatHidroQuantitativo {
  eh_estimativa_satelite?: boolean;
  aviso_metodologico?: string;
  variavel_fonte?: string;
  unidade?: string;
  periodo_acumulacao?: string;
  rio_das_ostras_ponto_mm_h: number;
  raio_25km_max_mm_h: number;
  raio_25km_media_mm_h?: number;
  raio_25km_area_ativa_pct?: number;
  entorno_120km_max_mm_h: number;
  entorno_120km_area_ativa_pct?: number;
}

export interface DsatProdutoItem {
  sigla: string;
  nome: string;
  produto_dsat?: string;
  fonte?: string;
  satelite?: string;
  banda?: string;
  modo_solar?: string;
  horario_utc?: string | null;
  horario_brt?: string | null;
  idade_minutos?: number | null;
  desatualizado?: boolean;
  disponivel_para_analise?: boolean;
  motivo_indisponibilidade?: string | null;
  caminho_local?: string | null;
  status_coleta?: string;
  rota_usada?: string | null;
  erro?: string | null;
  estatisticas?: Record<string, any> | null;
  quantitativo?: DsatHidroQuantitativo | null;
}

export interface DsatTathuSistema {
  distancia_km: number;
  direcao: string;
  fase: string;
  tmin_c?: number | null;
  fracao_convectiva_pct?: number;
  duracao_h?: number;
  area_km2?: number;
}

export interface DsatSateliteDataset {
  schema_version?: number;
  fonte?: string;
  portal_url?: string;
  area?: string;
  satelite?: string;
  atualizado_em_utc?: string | null;
  atualizado_em_brt?: string | null;
  horario_imagem_utc?: string | null;
  horario_imagem_brt?: string | null;
  idade_minutos?: number | null;
  desatualizado?: boolean;
  status_coleta?: string;
  rota_usada?: string | null;
  erro_coleta?: string | null;
  nota_sem_duplicacao?: string;
  produtos_exclusivos?: Partial<
    Record<'TRUE_COLOR_IR' | 'RADAR_CAPPI' | 'GLM_RAIOS' | 'HIDROEST' | 'NEVOEIRO_RGB' | 'AIRMASS', DsatProdutoItem>
  >;
  produtos_reserva?: Partial<Record<'TN' | 'IV' | 'VP' | 'VA' | 'VI', DsatProdutoItem>>;
  tathu_sistemas_convectivos?: {
    status_coleta?: string;
    horario_utc?: string | null;
    horario_brt?: string | null;
    total_sistemas_america_sul?: number;
    sistemas_ate_300km?: number;
    sistema_mais_proximo?: DsatTathuSistema | null;
    sistemas_proximos?: DsatTathuSistema[];
  } | null;
  resumo_observacional_dsat?: {
    disponivel?: boolean;
    aviso_desatualizado?: string | null;
    texto_resumo?: string;
    cruzamento_estacoes?: {
      chuva_medida_1h_max_mm?: number | null;
      chuva_medida_24h_max_mm?: number | null;
      estacao_pico_24h?: string | null;
      rio_jundia_nivel_m?: number | null;
      rio_jundia_status?: string | null;
    } | null;
  } | null;
}

export async function fetchDsatSateliteLive(): Promise<DsatSateliteDataset | null> {
  return fetchLatestRepoJson<DsatSateliteDataset>(
    'data/dsat_satelite.json',
    (item) => parseIsoMs(item.atualizado_em_utc || item.horario_imagem_utc),
    15000
  );
}

export interface InpeQueimadasFocoEvento {
  id: string;
  lat: number;
  lon: number;
  horario_utc: string;
  horario_brt: string;
  municipio: string;
  municipio_id?: string | null;
  estado: string;
  bioma?: string;
  em_rio_das_ostras: boolean;
  distancia_ro_km: number;
  azimute_desde_ro_deg?: number;
  direcao_desde_ro: string;
  frp_mw?: number | null;
  risco_fogo_ponto?: number | null;
  satelite_principal: string;
  satelites_detectores: string[];
  deteccoes_agrupadas: number;
  inclui_satelite_referencia: boolean;
}

export interface InpeQueimadasRiscoHorizonte {
  valor_mediano: number;
  valor_medio?: number;
  valor_minimo?: number;
  valor_maximo: number;
  nivel: string;
  nivel_maximo?: string;
  celulas_validas_municipio?: number;
  celulas_validas_regiao_15km?: number;
  recorte?: string;
  ultima_atualizacao_utc?: string | null;
  ultima_atualizacao_brt?: string | null;
}

export interface InpeQueimadasDataset {
  schema_version?: number;
  fonte?: string;
  portal_url?: string;
  dataserver_url?: string;
  municipio_foco?: { nome: string; uf: string; codigo_ibge: string; lat: number; lon: number };
  raio_entorno_km?: number;
  atualizado_em_utc?: string | null;
  atualizado_em_brt?: string | null;
  ultima_atualizacao_fonte_utc?: string | null;
  ultima_atualizacao_fonte_brt?: string | null;
  idade_minutos?: number | null;
  desatualizado?: boolean;
  status_coleta?: string;
  rota_usada?: string | null;
  erro_coleta?: string | null;
  metodo_contagem?: {
    satelite_referencia_oficial?: string;
    deduplicacao_multi_satelite?: string;
    satelites_ativos_nos_csvs?: string[];
    arquivo_10min_recente?: string | null;
  };
  aviso_interpretacao?: string;
  focos?: {
    ultimas_24h?: {
      rio_das_ostras_eventos_unicos: number;
      rio_das_ostras_satelite_referencia: number;
      raio_50km_eventos_unicos: number;
      raio_50km_satelite_referencia: number;
      raio_50km_deteccoes_brutas: number;
      estado_rj_satelite_referencia: number;
      estado_rj_deteccoes_brutas: number;
    };
    ultimas_48h?: {
      rio_das_ostras_eventos_unicos: number;
      rio_das_ostras_satelite_referencia: number;
      raio_50km_eventos_unicos: number;
      raio_50km_satelite_referencia: number;
      raio_50km_deteccoes_brutas: number;
      estado_rj_satelite_referencia: number;
      estado_rj_deteccoes_brutas: number;
    };
    lista_recentes_48h?: InpeQueimadasFocoEvento[];
  };
  risco_fogo?: {
    disponivel?: boolean;
    fonte_grade?: string;
    hoje?: InpeQueimadasRiscoHorizonte | null;
    amanha?: InpeQueimadasRiscoHorizonte | null;
    dia2?: InpeQueimadasRiscoHorizonte | null;
    dia3?: InpeQueimadasRiscoHorizonte | null;
    ultima_atualizacao_utc?: string | null;
  };
  fumaca_aerossois?: {
    disponivel?: boolean;
    produto?: string;
    data_referencia?: string;
    aod469_escalonado_0_1?: number;
    leitura_qualitativa?: string;
    nota_metodologica?: string;
    ultima_atualizacao_brt?: string | null;
    idade_horas?: number | null;
  };
  cruzamento_meteorologico?: {
    destaque_ui?: 'discreto' | 'moderado' | 'destaque';
    tempo_seco_quente_vento?: boolean;
    periodo_chuvoso_umido?: boolean;
    possibilidade_fumaca_vento?: boolean;
    focos_na_direcao_do_vento_24h?: number;
    aviso_fumaca?: string | null;
    meteorologia_referencia?: {
      temp_atual_c?: number | null;
      umidade_atual_pct?: number | null;
      vento_atual_kmh?: number | null;
      vento_direcao_deg?: number | null;
      vento_direcao_cardinal?: string | null;
      chuva_medida_24h_max_mm?: number | null;
      chuva_prevista_hoje_mm?: number | null;
      chuva_prevista_amanha_mm?: number | null;
    };
    resumo_integrado?: string;
  };
}

export async function fetchInpeQueimadasLive(): Promise<InpeQueimadasDataset | null> {
  return fetchLatestRepoJson<InpeQueimadasDataset>(
    'data/inpe_queimadas.json',
    (item) => parseIsoMs(item.atualizado_em_utc || item.ultima_atualizacao_fonte_utc),
    15000
  );
}

export interface IneaRadarToolDataset {
  schema_version?: number;
  fonte?: string;
  url?: string;
  endpoint?: string;
  disponivel?: boolean;
  status_coleta?: string;
  desatualizado?: boolean;
  cached_fallback?: boolean;
  estagio?: string | null;
  estagio_indice?: number | null;
  estagio_cor?: string | null;
  estagio_ultimo_valido?: string | null;
  estagio_indice_ultimo_valido?: number | null;
  atualizado_em?: string | null;
  horario_dado_utc?: string | null;
  horario_dado_brt?: string | null;
  coletado_em_utc?: string | null;
  coletado_em_brt?: string | null;
  idade_minutos?: number | null;
  validade_minutos?: number | null;
  rota_usada?: string | null;
  erro_coleta?: string | null;
  vizinhos_bacia?: Record<string, { estagio: string; estagio_indice: number; cor?: string }>;
  total_municipios_monitorados?: number;
}

export async function fetchIneaRadarToolLive(): Promise<IneaRadarToolDataset | null> {
  return fetchLatestRepoJson<IneaRadarToolDataset>(
    'data/radartool_cache.json',
    (item) => parseIsoMs(item.coletado_em_utc || item.horario_dado_utc || item.atualizado_em),
    12000
  );
}

export interface InmetEditorialLink {
  tipo_editorial: 'nota_tecnica' | 'informativo' | string;
  tipo_editorial_label: string;
  titulo: string;
  url_pdf: string;
  publicado_data_brt?: string;
}

export interface InmetEditorialDedupInfo {
  ativo: boolean;
  motivo?: string;
  par_id?: string;
  par_tipo_editorial?: string;
  par_tipo_editorial_label?: string;
  par_titulo?: string;
  par_url_pdf?: string;
  par_publicado_data_brt?: string;
}

export interface InmetNotaTecnicaItem {
  id: string;
  tipo_editorial?: 'nota_tecnica' | 'informativo' | string;
  tipo_editorial_label?: string;
  titulo: string;
  tipo: string;
  tema: string;
  sistemas?: string[];
  ano_listado?: number;
  mes_listado?: string;
  publicado_em_utc?: string | null;
  publicado_em_brt?: string | null;
  publicado_data_brt?: string | null;
  validade_inicio?: string | null;
  validade_fim?: string | null;
  validade_label?: string | null;
  vigente?: boolean;
  relevancia_ro?: 'rj_direto' | 'sudeste' | 'outra_regiao_ou_geral' | string;
  regioes_citadas?: string[];
  paginas?: number;
  url_pdf: string;
  resumo_regiao?: string;
  frases_curtas_card?: string[];
  links_oficiais?: InmetEditorialLink[];
  deduplicacao?: InmetEditorialDedupInfo | null;
}

export interface InmetNotasTecnicasDataset {
  schema_version?: number;
  fonte?: string;
  portal_url?: string;
  portal_informativos_url?: string;
  atualizado_em_utc?: string | null;
  atualizado_em_brt?: string | null;
  ultima_coleta_sucesso_utc?: string | null;
  ultima_publicacao_utc?: string | null;
  idade_horas?: number | null;
  status_coleta?: string;
  desatualizado?: boolean;
  rota_usada?: string | null;
  erro_coleta?: string | null;
  status_fontes_editorial?: Record<string, {
    status?: string;
    rota?: string | null;
    erro?: string | null;
    total_ano_atual_portal?: number;
    total_coletados?: number;
  }>;
  total_notas_2026_portal?: number;
  total_notas_coletadas?: number;
  total_informativos_2026_portal?: number;
  total_informativos_coletados?: number;
  total_itens_editoriais?: number;
  deduplicacao_resumo?: {
    total_pares_mesclados?: number;
    pares?: Array<{
      principal_id?: string;
      principal_titulo?: string;
      principal_tipo?: string;
      secundario_id?: string;
      secundario_titulo?: string;
      secundario_tipo?: string;
      motivo?: string;
    }>;
  };
  nota_destaque_vigente?: InmetNotaTecnicaItem | null;
  destaque_editorial_vigente?: InmetNotaTecnicaItem | null;
  informativo_vigente?: InmetNotaTecnicaItem | null;
  cruzamento_portal?: {
    disponivel?: boolean;
    avisos_inmet_ativos_ro?: string[];
    chuva_consenso_hoje_mm?: number | null;
    texto?: string | null;
  } | null;
  painel_enos?: {
    disponivel?: boolean;
    fase?: string;
    anomalia_nino34?: string | null;
    intensidade_tendencia?: string | null;
    tendencia_sudeste_chuva?: string | null;
    tendencia_sudeste_temp?: string | null;
    fonte_nota_id?: string | null;
    fonte_nota_titulo?: string | null;
    fonte_nota_data_brt?: string | null;
    fonte_nota_data_curta?: string | null;
    fonte_nota_url?: string | null;
    boletim_painel_titulo?: string | null;
    nota_metodologica?: string | null;
  } | null;
  destaque_mensal_inmet?: InmetNotaTecnicaItem | null;
  notas_recentes?: InmetNotaTecnicaItem[];
}

export async function fetchInmetNotasTecnicasLive(): Promise<InmetNotasTecnicasDataset | null> {
  return fetchLatestRepoJson<InmetNotasTecnicasDataset>(
    'data/inmet_notas_tecnicas.json',
    (item) => parseIsoMs(item.atualizado_em_utc || item.ultima_publicacao_utc),
    15000
  );
}

export interface ClimaSaudeEhfDia {
  data_iso: string;
  data_br: string;
  ehf: number;
  ratio_ehf99?: number | null;
  ehi_sig?: number | null;
  ehi_accl?: number | null;
  severidade_codigo: 'Normal' | 'Baixo' | 'Severo' | 'Extremo' | string;
  severidade_label: string;
  severidade_cor: string;
  severidade_ordem: number;
  tmin_c?: number | null;
  tmean_c?: number | null;
  tmax_c?: number | null;
  regime?: string;
  eh_hoje_painel?: boolean;
  eh_previsao?: boolean;
}

export interface ClimaSaudeEhfDataset {
  schema_version?: number;
  fonte?: string;
  portal_url?: string;
  portal_home_url?: string;
  modo?: string;
  modo_descricao?: string;
  municipio?: {
    cd_mun?: string;
    nome?: string;
    uf?: string;
    regiao?: string;
  };
  data_referencia_iso?: string | null;
  data_referencia_br?: string | null;
  janela_operacional?: {
    min_date?: string | null;
    ultima_consolidada_iso?: string | null;
    ultima_consolidada_br?: string | null;
    previsao_ate_iso?: string | null;
    previsao_ate_br?: string | null;
    resolvido_em_utc?: string | null;
    frequencia_atualizacao?: string | null;
  };
  atualizado_em_utc?: string | null;
  atualizado_em_brt?: string | null;
  ultima_coleta_sucesso_utc?: string | null;
  idade_horas?: number | null;
  status_coleta?: string;
  desatualizado?: boolean;
  rota_usada?: string | null;
  erro_coleta?: string | null;
  nivel_alto_ativo?: boolean;
  nivel_elevado_ativo?: boolean;
  limiares_municipio?: {
    tmean_p95_c?: number | null;
    tmean_p99_c?: number | null;
    ehf99?: number | null;
    ehf85?: number | null;
    tmax_pico_p75_c?: number | null;
    geoses?: number | null;
  };
  hoje?: ClimaSaudeEhfDia | null;
  proximos_dias?: ClimaSaudeEhfDia[];
  observados_recentes?: ClimaSaudeEhfDia[];
  escala_oficial_ehf?: Array<{
    codigo: string;
    rotulo: string;
    faixa_ratio: string;
    cor_hex: string;
    severidade_ordem: number;
    descricao: string;
  }>;
  cruzamento_portal?: {
    disponivel?: boolean;
    sensacao_termica_hoje_max_c?: number | null;
    sensacao_termica_prox_max_c?: number | null;
    cor_nivel_hoje?: string | null;
    avisos_onda_calor_inmet?: string[];
    estacoes_locais_apoio?: {
      dias_observados_base?: number | null;
      t30d_estacoes_media_c?: number | null;
      t3d_media_c?: number | null;
      tmax_3d_media_c?: number | null;
    } | null;
    explicacao_ehf_vs_sensacao?: string;
    texto?: string;
  } | null;
  orientacoes_saude?: string[];
  ses_rj?: {
    fonte?: string;
    papel?: string;
    portal_url?: string;
    monitora_rj_url?: string;
    municipio?: {
      cd_mun?: string;
      nome?: string;
      uf?: string;
      regiao_saude?: string;
    };
    disponivel?: boolean;
    status_coleta?: string;
    desatualizado?: boolean;
    rota_usada?: string | null;
    http_status?: number | null;
    idade_horas?: number | null;
    ultima_verificacao_utc?: string | null;
    ultima_verificacao_brt?: string | null;
    ultima_coleta_sucesso_utc?: string | null;
    data_referencia_iso?: string | null;
    data_referencia_br?: string | null;
    erro_coleta?: string | null;
    nota_status?: string | null;
    hoje?: Partial<ClimaSaudeEhfDia> | null;
    proximos_dias?: Partial<ClimaSaudeEhfDia>[];
    escala_oficial?: Array<{
      codigo: string;
      rotulo: string;
      cor_hex?: string;
      severidade_ordem?: number;
      descricao?: string;
    }>;
    orientacoes_oficiais?: string[];
  } | null;
  status_fontes?: {
    ses_rj?: string | null;
    nacional_ehf?: string | null;
  } | null;
  comparativo_fontes?: {
    fonte_ativa_principal?: string;
    ambas_disponiveis?: boolean;
    divergem?: boolean;
    resumo?: string;
  } | null;
}

export async function fetchClimaSaudeEhfLive(): Promise<ClimaSaudeEhfDataset | null> {
  return fetchLatestRepoJson<ClimaSaudeEhfDataset>(
    'data/clima_saude_ehf.json',
    (item) => parseIsoMs(item.atualizado_em_utc || item.ultima_coleta_sucesso_utc),
    15000
  );
}

export interface CptecPrecipScope {
  observado_mm?: number | null;
  normal_climatologica_mm?: number | null;
  anomalia_mm?: number | null;
  anomalia_pct?: number | null;
  classificacao?: string;
}

export interface CptecTempScope {
  observado_c?: number | null;
  normal_climatologica_c?: number | null;
  anomalia_c?: number | null;
  classificacao?: string;
}

export interface CptecMonitoramentoMapa {
  id: string;
  titulo?: string;
  variavel?: string;
  produto?: string;
  normal_climatologica?: string;
  recorte_mapa?: string;
  caminho_local: string;
  largura?: number;
  altura?: number;
  url_origem?: string;
  atualizado_origem_utc?: string | null;
  atualizado_origem_brt?: string | null;
  status?: string;
  erro?: string | null;
}

export interface CptecMonitoramentoBrasilDataset {
  schema_version?: number;
  fonte?: string;
  portal_url?: string;
  portal_global_url?: string;
  atualizado_em_utc?: string | null;
  atualizado_em_brt?: string | null;
  ultima_coleta_sucesso_utc?: string | null;
  ultima_atualizacao_origem_utc?: string | null;
  ultima_atualizacao_origem_brt?: string | null;
  idade_horas?: number | null;
  status_coleta?: string;
  desatualizado?: boolean;
  rota_usada?: string | null;
  erro_coleta?: string | null;
  frequencia_atualizacao?: string;
  mes_em_andamento?: {
    ano_mes?: string;
    periodo_label?: string;
    nota_metodologica?: string;
    climatologia_rio_das_ostras?: {
      mes?: number;
      mes_label?: string;
      recorte?: string;
      chuva_normal_mes_mm?: number | null;
      chuva_normal_referencia?: string;
      tmax_normal_mes_c?: number | null;
      tmin_normal_mes_c?: number | null;
      temp_normal_referencia?: string;
    } | null;
    acompanhamento_estacoes_locais?: {
      fonte?: string;
      ano_mes?: string;
      dias_registrados?: number | null;
      chuva_acumulada_media_mm?: number | null;
      pct_da_normal_mensal_cptec?: number | null;
      dias_com_chuva?: number | null;
      temp_min_c?: number | null;
      temp_max_c?: number | null;
    } | null;
    mapas?: CptecMonitoramentoMapa[];
  } | null;
  ultimo_mes_fechado?: {
    ano_mes?: string;
    periodo_label?: string;
    recorte_principal?: string;
    recorte_principal_label?: string;
    precipitacao_merge?: {
      produto?: string;
      normal_climatologica?: string;
      resolucao?: string;
      unidade?: string;
      atualizado_origem_utc?: string | null;
      rio_das_ostras?: CptecPrecipScope;
      contexto_estado_rj?: CptecPrecipScope;
      contexto_sudeste?: CptecPrecipScope;
    };
    temperatura_maxima_samet?: {
      produto?: string;
      normal_climatologica?: string;
      resolucao?: string;
      unidade?: string;
      atualizado_origem_utc?: string | null;
      rio_das_ostras?: CptecTempScope;
      contexto_estado_rj?: CptecTempScope;
      contexto_sudeste?: CptecTempScope;
    };
    temperatura_minima_samet?: {
      produto?: string;
      normal_climatologica?: string;
      resolucao?: string;
      unidade?: string;
      atualizado_origem_utc?: string | null;
      rio_das_ostras?: CptecTempScope;
      contexto_estado_rj?: CptecTempScope;
      contexto_sudeste?: CptecTempScope;
    };
  } | null;
  cruzamento_inmet_notas?: {
    disponivel?: boolean;
    nota_inmet_titulo?: string;
    nota_inmet_data_brt?: string;
    nota_inmet_validade?: string;
    nota_inmet_url?: string;
    fase_enos_inmet?: string;
    divergem?: boolean;
    divergencia_explicacao?: string | null;
    texto?: string;
  } | null;
}

export async function fetchCptecMonitoramentoBrasilLive(): Promise<CptecMonitoramentoBrasilDataset | null> {
  return fetchLatestRepoJson<CptecMonitoramentoBrasilDataset>(
    'data/cptec_monitoramento_brasil.json',
    (item) => parseIsoMs(item.atualizado_em_utc || item.ultima_coleta_sucesso_utc),
    15000
  );
}

export interface ChmCartaAnalise {
  versao_analise?: number;
  fonte_analise?: string;
  confiabilidade_extracao?: string;
  texto_oficial_chm_disponivel?: boolean;
  descricao_oficial?: string | null;
  previsao_area_delta_24h?: string | null;
  previsao_validade_utc?: string | null;
  altas?: Array<{ hpa?: number | null; lat: number; lon: number; coord?: string; dist_rj_km?: number; setor_rj?: string }>;
  baixas?: Array<{ hpa?: number | null; lat: number; lon: number; coord?: string; dist_rj_km?: number; setor_rj?: string }>;
  alta_dominante?: { hpa?: number | null; lat: number; lon: number; coord?: string; dist_rj_km?: number; setor_rj?: string } | null;
  frente_fria_dist_rj_km?: number | null;
  frente_fria_na_area_delta?: boolean;
  frente_fria_no_sudeste?: boolean;
  cavado_litoral_rj?: boolean;
  cavados_nota?: string | null;
  zcit_ativa?: boolean;
  classificacao_sinotica?: string;
  resumo_tecnico?: string;
}

export interface ChmCartaItem {
  ordem: number;
  mais_recente: boolean;
  fonte: string;
  arquivo: string;
  url_imagem: string;
  caminho_local: string;
  data_carta?: string;
  horario_rotulo: string;
  hora_utc?: string;
  horario_utc: string;
  horario_brt: string;
  idade_horas?: number | null;
  desatualizada?: boolean;
  dimensoes_px?: string | null;
  tamanho_bytes?: number | null;
  last_modified_http?: string | null;
  analise?: ChmCartaAnalise | null;
}

export interface ComparativoSinoticoInmetChm {
  comparacao_atual_valida: boolean;
  nivel_concordancia: 'concordam' | 'parcial_defasagem_horario' | 'parcial_posicionamento' | 'divergem' | 'comparacao_indisponivel' | string;
  rotulo_concordancia: string;
  inmet_horario: string;
  chm_horario: string;
  inmet_emitida_utc?: string | null;
  chm_emitida_utc?: string | null;
  inmet_idade_horas?: number | null;
  chm_idade_horas?: number | null;
  inmet_desatualizada?: boolean;
  chm_desatualizada?: boolean;
  defasagem_ciclos_horas?: number | null;
  muda_leitura_12_24h?: boolean;
  texto_comparativo: string;
  impacto_12_24h?: string | null;
  detalhes_sistemas?: string[];
}

export interface ChmCartasDataset {
  schema_version: number;
  fonte: string;
  credito?: string;
  portal_url?: string;
  meteoromarinha_url?: string;
  status_coleta: 'ok' | 'degraded_cache' | 'error' | string;
  rota_usada?: string;
  erro_coleta?: string | null;
  atualizado_em_utc?: string | null;
  atualizado_em_brt?: string | null;
  horario_carta_atual_utc?: string | null;
  horario_carta_atual_brt?: string | null;
  horario_carta_atual_rotulo?: string | null;
  idade_horas?: number | null;
  desatualizada?: boolean;
  carta_atual?: ChmCartaItem | null;
  carta_anterior?: ChmCartaItem | null;
  comparativo_inmet_chm?: ComparativoSinoticoInmetChm | null;
}

export async function fetchChmCartasLive(): Promise<ChmCartasDataset | null> {
  return fetchLatestRepoJson<ChmCartasDataset>(
    'data/chm_cartas.json',
    (item) => parseIsoMs(item.atualizado_em_utc || item.horario_carta_atual_utc),
    15000
  );
}

export interface ChmBeaufortConversion {
  escala_original?: string;
  nos_min?: number;
  nos_max?: number;
  nos_texto?: string;
  kmh_min?: number;
  kmh_max?: number;
  kmh_texto?: string;
  classificacao_omm?: string;
  nota_conversao?: string;
}

export interface ChmMeteoromarinhaAreaStruct {
  texto_integral?: string;
  vento?: {
    texto_boletim?: string | null;
    direcao?: string | null;
    forca_beaufort_min?: number | null;
    forca_beaufort_max?: number | null;
    forca_beaufort_texto?: string | null;
    conversao_explicita?: ChmBeaufortConversion | null;
    rajadas_beaufort_min?: number | null;
    rajadas_beaufort_max?: number | null;
    rajadas_beaufort_texto?: string | null;
    rajadas_conversao_explicita?: ChmBeaufortConversion | null;
  };
  mar_ondas?: {
    texto_boletim?: string | null;
    direcao?: string | null;
    altura_min_m?: number | null;
    altura_max_m?: number | null;
    altura_texto?: string | null;
    estado_mar_estimado_douglas?: string | null;
  };
  visibilidade?: {
    escrita_no_texto_boletim?: string | null;
    campo_oficial_mapa_chm?: string | null;
  };
  tempo_previsto?: {
    escrito_no_texto_boletim?: string | null;
    campo_oficial_mapa_chm?: string | null;
    sem_fenomeno_adverso_destacado?: boolean;
  };
  tendencia?: string | null;
}

export interface ChmMeteoromarinhaValidade {
  codigo_utc?: string | null;
  inicio_utc?: string | null;
  fim_utc?: string | null;
  inicio_brt?: string | null;
  fim_brt?: string | null;
}

export interface ChmMeteoromarinhaDataset {
  schema_version: number;
  fonte: string;
  credito?: string;
  portal_url?: string;
  status_coleta: 'ok' | 'degraded_cache' | 'error' | string;
  rota_usada?: string;
  erro_coleta?: string | null;
  atualizado_em_utc?: string | null;
  atualizado_em_brt?: string | null;
  emissao_utc?: string | null;
  emissao_brt?: string | null;
  validade_24h_inicio_utc?: string | null;
  validade_24h_fim_utc?: string | null;
  validade_24h_inicio_brt?: string | null;
  validade_24h_fim_brt?: string | null;
  idade_horas?: number | null;
  vencido?: boolean;
  desatualizado?: boolean;
  boletim_atual?: {
    emissao_utc?: string | null;
    emissao_brt?: string | null;
    idade_horas?: number | null;
    validade_24h?: ChmMeteoromarinhaValidade | null;
    validade_48h?: ChmMeteoromarinhaValidade | null;
    vencido?: boolean;
    parte_dois_sinotica?: {
      codigo_utc?: string | null;
      referencia_utc?: string | null;
      referencia_brt?: string | null;
      texto?: string | null;
    } | null;
    area_delta?: {
      nome_oficial?: string;
      previsao_24h?: ChmMeteoromarinhaAreaStruct | null;
      previsao_48h?: ChmMeteoromarinhaAreaStruct | null;
    } | null;
    outras_areas_24h?: Record<string, string>;
    outras_areas_48h?: Record<string, string>;
  } | null;
  cruzamento_area_delta?: {
    comparacao_atual_valida: boolean;
    status: string;
    rotulo: string;
    divergencias?: string[];
    resumo: string;
  } | null;
}

export interface ChmMeteoceanWindow {
  horizonte_h: number;
  passos_considerados: number;
  onda_min_m?: number | null;
  onda_max_m?: number | null;
  onda_direcao_predominante?: string | null;
  vento_max_nos?: number | null;
  vento_max_kmh?: number | null;
  vento_beaufort_max?: number | null;
  vento_direcao_predominante?: string | null;
  rajada_max_nos?: number | null;
  rajada_max_kmh?: number | null;
  visibilidade_min_km?: number | null;
}

export interface ChmMeteoceanStep {
  inicio_utc?: string | null;
  fim_utc?: string | null;
  data_br?: string | null;
  dia_semana?: string | null;
  faixa_brt?: string | null;
  vento_max_nos?: number | null;
  vento_max_kmh?: number | null;
  vento_beaufort?: number | null;
  vento_direcao?: string | null;
  rajada_nos?: number | null;
  rajada_kmh?: number | null;
  onda_altura_sig_m?: number | null;
  onda_direcao?: string | null;
  visibilidade_km?: number | null;
  condicao?: string | null;
}

export interface ChmMeteoceanDataset {
  schema_version: number;
  fonte: string;
  credito?: string;
  portal_url?: string;
  fonte_coleta_url?: string;
  rodada_modelos?: string | null;
  ponto_referencia?: {
    id?: string;
    nome?: string;
    latitude?: number;
    longitude?: number;
    no_ondas_offshore_lat?: number;
    no_ondas_offshore_lon?: number;
  } | null;
  status_coleta: 'ok' | 'degraded_cache' | 'error' | string;
  rota_usada?: string;
  erro_coleta?: string | null;
  atualizado_em_utc?: string | null;
  atualizado_em_brt?: string | null;
  emissao_utc?: string | null;
  emissao_brt?: string | null;
  idade_horas?: number | null;
  horizonte?: {
    inicio_utc?: string | null;
    fim_utc?: string | null;
    total_horas?: number | null;
  } | null;
  vencida?: boolean;
  desatualizada?: boolean;
  variaveis_disponibilidade?: Record<string, { disponivel: boolean; motivo?: string; unidade_oficial?: string }>;
  janelas_horizonte?: Partial<Record<'24h' | '48h' | '72h', ChmMeteoceanWindow | null>>;
  passos_6h?: ChmMeteoceanStep[];
  cruzamento_fontes_mar?: {
    comparacao_atual_valida: boolean;
    status: string;
    rotulo: string;
    divergencias?: string[];
    resumo: string;
  } | null;
}

export async function fetchChmMeteoromarinhaLive(): Promise<ChmMeteoromarinhaDataset | null> {
  return fetchLatestRepoJson<ChmMeteoromarinhaDataset>(
    'data/chm_meteoromarinha.json',
    (item) => parseIsoMs(item.atualizado_em_utc || item.emissao_utc),
    15000
  );
}

export async function fetchChmMeteoceanLive(): Promise<ChmMeteoceanDataset | null> {
  return fetchLatestRepoJson<ChmMeteoceanDataset>(
    'data/chm_meteoceanografica.json',
    (item) => parseIsoMs(item.atualizado_em_utc || item.emissao_utc),
    15000
  );
}

export interface GeoRiskEntry {
  indice_prob?: number | null;
  nivel_codigo: string;
  nivel_rotulo: string;
  nivel_ordem: number;
  cor: string;
  prob_pontuais_pct?: number | null;
  prob_esparsos_pct?: number | null;
  prob_generalizados_pct?: number | null;
}

export interface GeoRiskHexCell extends GeoRiskEntry {
  cd_hex: string;
  area_pct_municipio: number;
  setor_aproximado?: string;
  centroide_lat?: number | null;
  centroide_lon?: number | null;
}

export interface GeoRiskMunEntry extends GeoRiskEntry {
  cd_mun: string;
  nome: string;
  destaque?: boolean;
}

export interface GeoRiskHorizonData {
  dia: number;
  rotulo: string;
  data_previsao?: string | null;
  ultima_atualizacao_utc?: string | null;
  ultima_atualizacao_brt?: string | null;
  nruntimes?: number | null;
  fonte_chuva_observada?: string | null;
  rio_das_ostras_grade_hex?: {
    nivel_maximo?: GeoRiskHexCell | null;
    nivel_predominante?: {
      nivel_codigo: string;
      nivel_rotulo: string;
      nivel_ordem: number;
      cor: string;
      percentual_area: number;
    } | null;
    percentual_area_por_nivel?: Record<string, number>;
    celulas_municipio?: GeoRiskHexCell[];
  } | null;
  rio_das_ostras_municipal?: (GeoRiskEntry & { cd_mun: string; nome: string }) | null;
  regiao_imediata_macae_ro?: (GeoRiskEntry & { cd_ime: string; nome: string }) | null;
  regiao_imediata_cabo_frio?: (GeoRiskEntry & { cd_ime: string; nome: string }) | null;
  municipios_redec1?: GeoRiskMunEntry[];
}

export interface CemadenGeoRiskDataset {
  schema_version: number;
  fonte: string;
  credito?: string;
  portal_url?: string;
  status_coleta: 'ok' | 'degraded_cache' | 'error' | string;
  rota_usada?: string;
  erro_coleta?: string | null;
  atualizado_em_utc?: string | null;
  atualizado_em_brt?: string | null;
  emissao_grade_utc?: string | null;
  emissao_grade_brt?: string | null;
  idade_horas?: number | null;
  desatualizado?: boolean;
  mapa_local?: string | null;
  horizontes?: Partial<Record<'dia_0' | 'dia_1' | 'dia_2' | 'dia_3', GeoRiskHorizonData>>;
  cruzamento_riscos?: {
    comparacao_atual_valida: boolean;
    status: string;
    rotulo: string;
    diferencas?: string[];
    resumo: string;
  } | null;
}

export async function fetchCemadenGeoRiskLive(): Promise<CemadenGeoRiskDataset | null> {
  return fetchLatestRepoJson<CemadenGeoRiskDataset>(
    'data/cemaden_georisk.json',
    (item) => parseIsoMs(item.atualizado_em_utc || item.emissao_grade_utc),
    15000
  );
}

export interface ReindescHumanDamages {
  obitos?: number | string | null;
  feridos?: number | string | null;
  desabrigados?: number | string | null;
  desalojados?: number | string | null;
  desaparecidos?: number | string | null;
  afetados?: number | string | null;
}

export interface ReindescRecord {
  row_id?: string | null;
  id_ocorrencia?: number | null;
  data_ocorrencia?: string | null;
  horario_ocorrencia?: string | null;
  precisao_horario?: string | null;
  data_hora_registro?: string | null;
  uf?: string;
  municipio: string;
  municipio_reindesc?: string | null;
  codibge?: string;
  tipologia: string;
  tipo_evento_registrado: string;
  categoria_principal: string;
  categorias_presentes?: string[];
  magnitude: string;
  magnitude_rotulo: string;
  precisao_espacial?: string | null;
  localizacao?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  evento_descricao?: string | null;
  nivel_alerta_associado?: string | null;
  declarou_emergencia?: string | null;
  declarou_emergencia_rotulo?: string | null;
  area_risco_mapeada?: string | null;
  area_risco_mapeada_rotulo?: string | null;
  nome_rio_corrego?: string | null;
  nivel_rio?: number | null;
  observacoes?: string | null;
  id_alerta?: number | null;
  danos_humanos?: ReindescHumanDamages | null;
}

export interface ReindescStats {
  total_registros: number;
  por_tipologia: { Hidro: number; Geo: number; Outro?: number };
  por_tipo: { tipo: string; total: number }[];
  por_tipo_bruto?: { tipo: string; total: number }[];
  por_magnitude: { GP: number; MP: number; PP: number };
  por_ano: { ano: number; total: number; hidro: number; geo: number }[];
  por_mes: { mes: number; rotulo: string; total: number; hidro: number; geo: number }[];
  evento_mais_recente: ReindescRecord | null;
  eventos_mais_graves: ReindescRecord[];
}

export interface ReindescMunicipioResumo {
  codibge: string;
  nome: string;
  destaque?: boolean;
  presente_no_reindesc: boolean;
  total_registros: number;
  hidro: number;
  geo: number;
  por_magnitude: { GP: number; MP: number; PP: number };
  ultimo_registro_data?: string | null;
}

export interface CemadenReindescDataset {
  schema_version: number;
  fonte: string;
  credito?: string;
  portal_url?: string;
  api_base?: string;
  natureza_dado?: string;
  status_coleta: 'ok' | 'degraded_cache' | 'error' | string;
  desatualizado?: boolean;
  rota_usada?: string;
  verificado_em_nuvem?: boolean;
  erro_coleta?: string | null;
  coletado_em_utc?: string | null;
  coletado_em_brt?: string | null;
  tentativa_falha_em_brt?: string | null;
  periodo_coberto?: {
    data_inicio?: string | null;
    data_fim_base?: string | null;
    data_corte_efetiva?: string | null;
    nota_corte?: string | null;
    total_registros_brasil?: number | null;
    municipios_rj_na_base?: number | null;
    total_municipios_rj?: number | null;
  } | null;
  acesso_publico_sem_login?: boolean;
  danos_humanos_disponiveis: boolean;
  nota_danos_humanos?: string;
  ressalva_completude: string;
  rio_das_ostras: {
    codibge: string;
    nome: string;
    presente_no_reindesc: boolean;
    observacao_local?: string;
    estatisticas: ReindescStats;
    registros: ReindescRecord[];
  };
  redec1_regional: {
    nome: string;
    total_municipios_analisados?: number;
    municipios_com_registros?: number;
    estatisticas: ReindescStats;
    resumo_por_municipio: ReindescMunicipioResumo[];
    registros: ReindescRecord[];
  };
}

export async function fetchCemadenReindescLive(): Promise<CemadenReindescDataset | null> {
  return fetchLatestRepoJson<CemadenReindescDataset>(
    'data/cemaden_reindesc.json',
    (item) => parseIsoMs(item.coletado_em_utc),
    15000
  );
}

export async function fetchBalneabilidadeHistoricoLive(): Promise<BalneabilidadeHistoricoDataset | null> {
  return fetchLatestRepoJson<BalneabilidadeHistoricoDataset>(
    'data/balneabilidade_historico.json',
    (item) => parseIsoMs(item.atualizado_utc),
    15000
  );
}

export interface PrevotsDataset {
  fonte: string;
  credito: string;
  url_oficial: string;
  url_mapa_oficial?: string;
  mapa_local?: string | null;
  mapa_credito?: string;
  carater_experimental: boolean;
  aviso_enquadramento: string;
  emissao_utc: string;
  emissao_brt: string;
  validade_inicio_utc: string;
  validade_inicio_brt: string;
  validade_fim_utc: string;
  validade_fim_brt: string;
  validade_rotulo: string;
  vigente: boolean;
  expirada: boolean;
  idade_emissao_horas?: number | null;
  rio_das_ostras: {
    nivel_num: number;
    nivel_codigo: string;
    nivel_label: string;
    nivel_curto: string;
    cor_hex: string;
    resumo_nivel: string;
    metodo_determinacao: string;
    metodo_determinacao_label: string;
    citado_no_texto_niveis: boolean;
    riscos_citados: string[];
    observacao_area: string;
  };
  niveis_ativos_brasil?: Array<{
    nivel_num: number;
    nivel: string;
    descricao: string;
    cita_rj_ou_sudeste?: boolean;
    cita_rio_das_ostras?: boolean;
  }>;
  discussao_resumo_sudeste_rj: string;
  discussao_trecho_original?: string;
  glossario_termos_citados?: Array<{ termo: string; explicacao: string }>;
  prets_nota?: string;
  coleta_status?: {
    status: string;
    atualizado_ok: boolean;
    rota?: string;
    ultima_tentativa_utc?: string;
    ultima_tentativa_brt?: string;
    erro?: string | null;
  };
}

export async function fetchPrevotsLive(): Promise<PrevotsDataset | null> {
  return fetchLatestRepoJson<PrevotsDataset>(
    'data/prevots.json',
    (item) => Math.max(parseIsoMs(item.emissao_utc), parseIsoMs(item.coleta_status?.ultima_tentativa_utc)),
    15000
  );
}

export interface IneaIqarPollutant {
  codigo: string;
  nome: string;
  unidade: string;
  periodo_media: string;
  iqar_subindice: number | null;
  classificacao_subindice: string;
  concentracao_1h: number | null;
  concentracao_media_periodo: number | null;
  amostras_periodo?: number | null;
  medicao_conc_brt?: string | null;
  dominante: boolean;
  explicacao_curta: string;
}

export interface IneaIqarHistoryPoint {
  hora_brt: string;
  medicao_brt: string;
  medicao_utc: string;
  iqar: number | null;
  poluente_dominante: string | null;
  subindices?: Record<string, number | null>;
}

export interface IneaIqarStation {
  station_id: number;
  nome: string;
  municipio: string;
  regiao: string;
  lat: number;
  lon: number;
  distancia_rio_das_ostras_km: number;
  papel: string;
  justificativa_escolha?: string;
  online: boolean;
  status_estacao: 'online' | 'fora_do_ar' | string;
  iqar: number | null;
  nivel: string;
  classificacao: string;
  cor_hex: string;
  orientacao_oficial: string;
  poluente_dominante: string | null;
  poluente_dominante_nome?: string | null;
  poluente_dominante_explicacao?: string | null;
  poluente_dominante_periodo_media?: string | null;
  medicao_utc: string | null;
  medicao_brt: string | null;
  idade_medicao_horas: number | null;
  desatualizado_medicao: boolean;
  usando_ultimo_dado_bom?: boolean;
  poluentes_medidos: string[];
  poluentes: IneaIqarPollutant[];
  tendencia_24h?: {
    direcao: 'melhora' | 'estavel' | 'piora' | 'indisponivel' | string;
    rotulo: string;
    delta_iqar: number | null;
    media_recente_3h: number | null;
    media_anterior_3h: number | null;
    amostras_validas: number;
  } | null;
  historico_24h: IneaIqarHistoryPoint[];
}

export interface IneaIqarScaleLevel {
  nivel: string;
  classificacao: string;
  iqar_min: number;
  iqar_max: number;
  cor_hex: string;
  orientacao_oficial: string;
}

export interface IneaIqarDataset {
  schema_version?: number;
  fonte: string;
  credito: string;
  base_legal?: string;
  url_oficial: string;
  url_painel_vivo?: string;
  frequencia_fonte?: string;
  municipio_referencia_portal?: string;
  possui_estacao_em_rio_das_ostras: boolean;
  aviso_representatividade: string;
  coletado_em_utc: string;
  coletado_em_brt: string;
  ultima_leitura_rede_rj_utc?: string | null;
  total_estacoes_rede_rj?: number | null;
  desatualizado: boolean;
  estacao_principal_online: boolean;
  aviso_estacao_principal?: string | null;
  estacao_principal: IneaIqarStation | null;
  estacoes_vizinhas: IneaIqarStation[];
  escala_oficial: IneaIqarScaleLevel[];
  coleta_status?: {
    atualizado_ok: boolean;
    rota?: string;
    tentativa_utc?: string;
    tentativa_brt?: string;
    ultima_coleta_sucesso_utc?: string;
    erro?: string | null;
    aviso?: string;
  };
}

export async function fetchIneaIqarLive(): Promise<IneaIqarDataset | null> {
  return fetchLatestRepoJson<IneaIqarDataset>(
    'data/inea_iqar.json',
    (item) => Math.max(parseIsoMs(item.coletado_em_utc), parseIsoMs(item.estacao_principal?.medicao_utc)),
    15000
  );
}
