# Fontes públicas da pesquisa de mercado

## Objetivo

A pesquisa de mercado consulta fontes públicas e gratuitas sem depender de APIs comerciais. Os adaptadores nunca devem transformar metadados de catálogo em amostras individuais: somente registros com preço/valor de referência, área e origem verificável podem entrar no fluxo de candidatos.

## Porto Alegre/RS — ITBI

- Portal: https://dadosabertos.poa.br/dataset/itbi
- API CKAN: https://dadosabertos.poa.br/api/3/action/
- Conjunto: `dd8ee5be-06f4-4107-a3bf-5e15aebba6c1`
- Recurso de referência 2026: `b4cf6e78-6cb9-41f7-8ef7-57dc67feda0c`
- Licença indicada pelo portal: Creative Commons Attribution.
- Descoberta: `package_show` procura o recurso ITBI ativo mais recente com DataStore habilitado. `ITBI_POA_RESOURCE_ID` pode sobrescrever o recurso descoberto; não é obrigatório.
- Coleta: `datastore_search`, ordenação por `data_estimativa desc`, até 3 páginas de 100 registros.
- Campos: `base_de_calculo`, `perc_transmitido`, `situacao`, `data_pagamento`, `data_estimativa`, `area_constr_privativa`, `area_constr_total`, `area_total_terreno`, `logradouro`, `n_endereco`, `n_unidade`, `bairro`.
- Filtros de qualidade: somente situação paga (quando o campo existe), transferência integral quando o percentual está disponível, valor e área positivos.
- Limitação: `base_de_calculo` é a base fiscal da guia de ITBI; não comprova, por si só, o preço efetivamente negociado. A amostra recebe confiança baixa e exige revisão do responsável técnico.

## Recife/PE — ITBI

- Portal: https://dados.recife.pe.gov.br/dataset/imposto-sobre-transmissao-de-bens-imoveis-itbi
- API CKAN: https://dados.recife.pe.gov.br/api/3/action/
- Conjunto: `ae32808e-ab98-4fe4-bacf-a72b2ac14551`
- Recurso de referência 2026: `fc95e204-a121-4b7a-94b2-e4420539c0d1`
- Licença indicada pelo portal: Open Data Commons Open Database License (ODbL).
- Descoberta: `package_show` procura o recurso ITBI ativo mais recente com DataStore habilitado. `ITBI_RECIFE_RESOURCE_ID` pode sobrescrever o recurso descoberto; não é obrigatório.
- Coleta: `datastore_search`, ordenação por `data_transacao desc`, até 3 páginas de 100 registros.
- Campos: `valor_avaliacao`, `area_construida`, `area_terreno`, `tipo_imovel`, `tipo_construcao`, `tipo_ocupacao`, `data_transacao`, `bairro`, `logradouro`, `numero`, `complemento`, `latitude`, `longitude`, `ano_construcao`, `padrao_acabamento`, `estado_conservacao`.
- Limitação: o campo `valor_avaliacao` é o valor de avaliação publicado na base e não comprova isoladamente o preço negociado. A amostra recebe confiança baixa e exige revisão do responsável técnico.

## Regras de qualidade e segurança

1. Não misturar oferta, transação, base cadastral e estatística agregada como se fossem a mesma natureza de dado.
2. Não inventar registros nem preencher valores ausentes por estimativa.
3. Não incorporar registros sem valor e área válidos.
4. Não tratar transferência parcial como imóvel integral.
5. Preservar fonte, link, identificador externo, data e limitações na amostra.
6. Consultar fontes públicas com timeout, HTTPS, allowlist de host e sem seguir redirecionamentos externos.
7. Falha de uma página/provedor não deve descartar dados já obtidos dos demais.
8. Expansão nacional de fontes deve ocorrer por adaptadores com esquema e licença validados; encontrar um dataset em catálogo não significa que ele contenha comparáveis prontos.


## Cobertura municipal

Os adaptadores ITBI específicos descritos acima são fontes oportunistas: são consultados somente quando o imóvel pesquisado corresponde à origem dos dados. Eles **não** definem municípios permitidos nem limitam a pesquisa.

A pesquisa geral aceita qualquer município brasileiro, valida a localidade pelo IBGE e consulta o catálogo nacional de dados abertos com o município informado. Não existe lista de cidades suportadas, bloqueio por município ou status de "fora de cobertura". A ausência de uma fonte transacional específica significa apenas que aquela fonte não foi encontrada; não impede a pesquisa geral, a inclusão de ofertas ou a análise de outras evidências.
