// CONFIGURAÇÃO DO BACK-END (SUPABASE AUTH + REST)
// =========================================
const SUPABASE_URL = 'https://sufszeczfwfryceobuck.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InN1ZnN6ZWN6ZndmcnljZW9idWNrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ4NDEwOTcsImV4cCI6MjExMDQxNzA5N30.ggpQI1-Zx0T2Rfr5lVtJvHUQbPpUE0Gv_2j5dQTtfL4';

// Tempo limite de sessão por inatividade (em minutos)
const TEMPO_SESSAO_MINUTOS = 30;

// Limites de segurança para importação de JSON
const MAX_TAMANHO_JSON_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_ITENS_IMPORTACAO = 5000;
const CATEGORIAS_PERMITIDAS = ['Fatura', 'Essencial', 'Alimentacao', 'Transporte', 'Superfluo', 'Outro', 'Salario'];
const TIPOS_PERMITIDOS = ['entrada', 'saida'];

let usuarioLogado = JSON.parse(sessionStorage.getItem('verde_usuario_logado')) || null;

function obterHeadersAuth() {
    const token = usuarioLogado?.access_token || SUPABASE_KEY;
    return {
        'apikey': SUPABASE_KEY,
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Prefer': 'return=representation'
    };
}

// =========================================
// SEGURANÇA: EXPIRAÇÃO AUTOMÁTICA DE SESSÃO
// =========================================
function verificarSessaoAtiva() {
    if (!usuarioLogado) return false;
    const agora = Date.now();

    if (agora > usuarioLogado.expira_em) {
        forcarLogoutPorSeguranca();
        return false;
    }

    usuarioLogado.expira_em = agora + (TEMPO_SESSAO_MINUTOS * 60 * 1000);
    sessionStorage.setItem('verde_usuario_logado', JSON.stringify(usuarioLogado));
    return true;
}

function forcarLogoutPorSeguranca() {
    sessionStorage.removeItem('verde_usuario_logado');
    usuarioLogado = null;
    pilhaDesfazer = [];
    pilhaRefazer = [];
    atualizarBotoesHistorico();
    atualizarBarraUsuario();
    carregarTransacoes();
    abrirModalAuth('Sua sessão expirou por segurança. Faça login novamente para continuar.', null);
}

setInterval(verificarSessaoAtiva, 60000);

const formTransacao = document.getElementById('form-transacao');
const listaTransacoes = document.getElementById('lista-transacoes');
const filtroMes = document.getElementById('filtro-mes');
const mesLancamento = document.getElementById('mes-lancamento');
const selectCategoria = document.getElementById('categoria');
const selectTipo = document.getElementById('tipo');

const CORES_CATEGORIAS = {
    'Fatura': '#fb7185',
    'Essencial': '#60a5fa',
    'Alimentacao': '#fbbf24',
    'Transporte': '#a78bfa',
    'Superfluo': '#f472b6',
    'Outro': '#94a3b8',
    'Salario': '#34d399'
};

const hoje = new Date();
const mesAtualFormatado = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`;
filtroMes.value = mesAtualFormatado;
mesLancamento.value = mesAtualFormatado;

let areasTorresClicaveis = [];
let acaoPendente = null;
let transacoes = [];

let pilhaDesfazer = [];
let pilhaRefazer = [];

function formatarMoeda(valor) {
    return Number(valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function persistirDadosLocais() {
    if (!usuarioLogado) {
        sessionStorage.setItem('verde_dados_visitante', JSON.stringify(transacoes));
    }
}

// =========================================
// SEGURANÇA: SANITIZAÇÃO E VALIDAÇÃO DE JSON
// =========================================
function sanitizarTexto(texto) {
    if (typeof texto !== 'string') return 'Lançamento';
    // Remove tags HTML e caracteres de controle perigosos
    const limpo = texto
        .replace(/<[^>]*>?/gm, '')
        .replace(/[\u0000-\u001F\u007F]/g, '')
        .trim();
    return (limpo || 'Lançamento').slice(0, 100);
}

function validarESanitizarBackupJSON(conteudoBruto) {
    // Aceita tanto um array direto quanto um objeto wrapper { transacoes: [...] }
    let listaBruta = null;

    if (Array.isArray(conteudoBruto)) {
        listaBruta = conteudoBruto;
    } else if (conteudoBruto && typeof conteudoBruto === 'object' && Array.isArray(conteudoBruto.transacoes)) {
        listaBruta = conteudoBruto.transacoes;
    } else {
        throw new Error('Estrutura inválida: o arquivo deve conter uma lista de lançamentos.');
    }

    if (listaBruta.length === 0) {
        throw new Error('O arquivo JSON está vazio.');
    }

    if (listaBruta.length > MAX_ITENS_IMPORTACAO) {
        throw new Error(`Limite excedido: máximo de ${MAX_ITENS_IMPORTACAO} lançamentos por arquivo.`);
    }

    const itensValidados = [];
    const regexMes = /^\d{4}-(0[1-9]|1[0-2])$/;

    listaBruta.forEach((item, index) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
            throw new Error(`Registro #${index + 1} está corrompido.`);
        }

        const valorNum = Number(item.valor);
        if (!Number.isFinite(valorNum) || valorNum <= 0 || valorNum > 999999999) {
            throw new Error(`Registro #${index + 1} possui um valor financeiro inválido.`);
        }

        const mesStr = String(item.mes || '').trim();
        if (!regexMes.test(mesStr)) {
            throw new Error(`Registro #${index + 1} possui data/mês inválido (esperado AAAA-MM).`);
        }

        const tipoStr = String(item.tipo || '').trim().toLowerCase();
        if (!TIPOS_PERMITIDOS.includes(tipoStr)) {
            throw new Error(`Registro #${index + 1} possui tipo inválido (deve ser entrada ou saída).`);
        }

        const categoriaStr = CATEGORIAS_PERMITIDAS.includes(item.categoria)
            ? item.categoria
            : 'Outro';

        itensValidados.push({
            id: Date.now() + index,
            descricao: sanitizarTexto(item.descricao),
            valor: Number(valorNum.toFixed(2)),
            mes: mesStr,
            tipo: tipoStr,
            categoria: categoriaStr
        });
    });

    return itensValidados;
}

// =========================================
// COMUNICAÇÃO COM O BANCO NA NUVEM (SUPABASE)
// =========================================
async function carregarTransacoes() {
    if (!usuarioLogado || !verificarSessaoAtiva()) {
        transacoes = JSON.parse(sessionStorage.getItem('verde_dados_visitante')) || [];
        atualizarInterface(true);
        return;
    }

    try {
        const resposta = await fetch(
            `${SUPABASE_URL}/rest/v1/transacoes?user_id=eq.${usuarioLogado.id}&order=id.asc`,
            { method: 'GET', headers: obterHeadersAuth() }
        );

        if (resposta.status === 401) {
            forcarLogoutPorSeguranca();
            return;
        }

        if (resposta.ok) {
            transacoes = await resposta.json();
        }
    } catch (erro) {
        console.warn('Erro de conexão com a nuvem:', erro);
    }

    atualizarInterface(true);
}

async function salvarTransacaoNuvem(item) {
    persistirDadosLocais();
    if (!usuarioLogado || !verificarSessaoAtiva()) return;

    try {
        const payload = {
            user_id: usuarioLogado.id,
            usuario_email: usuarioLogado.email,
            descricao: sanitizarTexto(item.descricao),
            valor: Number(item.valor),
            mes: item.mes,
            tipo: item.tipo,
            categoria: item.categoria
        };

        const resposta = await fetch(`${SUPABASE_URL}/rest/v1/transacoes`, {
            method: 'POST',
            headers: obterHeadersAuth(),
            body: JSON.stringify(payload)
        });

        if (resposta.status === 401) {
            forcarLogoutPorSeguranca();
            return;
        }

        if (resposta.ok) {
            const criados = await resposta.json();
            if (criados && criados.length > 0) {
                item.id = criados[0].id;
                atualizarInterface(false);
            }
        }
    } catch (erro) {
        console.warn('Sem conexão com a nuvem no momento:', erro);
    }
}

async function excluirTransacaoNuvem(id) {
    persistirDadosLocais();
    if (!usuarioLogado || !verificarSessaoAtiva()) return;

    try {
        await fetch(`${SUPABASE_URL}/rest/v1/transacoes?id=eq.${id}`, {
            method: 'DELETE',
            headers: obterHeadersAuth()
        });
    } catch (erro) {
        console.warn('Erro ao excluir na nuvem:', erro);
    }
}

async function sincronizarListaCompletaNuvem() {
    persistirDadosLocais();
    if (!usuarioLogado || !verificarSessaoAtiva()) return false;

    try {
        const delResp = await fetch(`${SUPABASE_URL}/rest/v1/transacoes?user_id=eq.${usuarioLogado.id}`, {
            method: 'DELETE',
            headers: obterHeadersAuth()
        });

        if (delResp.status === 401) {
            forcarLogoutPorSeguranca();
            return false;
        }

        if (transacoes.length > 0) {
            const lote = transacoes.map(t => ({
                user_id: usuarioLogado.id,
                usuario_email: usuarioLogado.email,
                descricao: sanitizarTexto(t.descricao),
                valor: Number(t.valor),
                mes: t.mes,
                tipo: t.tipo,
                categoria: t.categoria
            }));

            const resposta = await fetch(`${SUPABASE_URL}/rest/v1/transacoes`, {
                method: 'POST',
                headers: obterHeadersAuth(),
                body: JSON.stringify(lote)
            });

            if (resposta.ok) {
                transacoes = await resposta.json();
                atualizarInterface(false);
                return true;
            }
            return false;
        }
        return true;
    } catch (erro) {
        console.warn('Erro ao sincronizar lista:', erro);
        return false;
    }
}

// =========================================
// CONTROLE DE HISTÓRICO (DESFAZER / REFAZER)
// =========================================
function registrarEstadoAnterior() {
    pilhaDesfazer.push(JSON.stringify(transacoes));
    if (pilhaDesfazer.length > 30) pilhaDesfazer.shift();
    pilhaRefazer = [];
    atualizarBotoesHistorico();
}

function atualizarBotoesHistorico() {
    const btnDesfazer = document.getElementById('btn-desfazer');
    const btnRefazer = document.getElementById('btn-refazer');

    if (pilhaDesfazer.length > 0) btnDesfazer.classList.remove('oculto');
    else btnDesfazer.classList.add('oculto');

    if (pilhaRefazer.length > 0) btnRefazer.classList.remove('oculto');
    else btnRefazer.classList.add('oculto');
}

async function executarDesfazer() {
    if (pilhaDesfazer.length === 0) return;
    pilhaRefazer.push(JSON.stringify(transacoes));
    transacoes = JSON.parse(pilhaDesfazer.pop());
    atualizarBotoesHistorico();
    atualizarInterface(true);
    await sincronizarListaCompletaNuvem();
}

async function executarRefazer() {
    if (pilhaRefazer.length === 0) return;
    pilhaDesfazer.push(JSON.stringify(transacoes));
    transacoes = JSON.parse(pilhaRefazer.pop());
    atualizarBotoesHistorico();
    atualizarInterface(true);
    await sincronizarListaCompletaNuvem();
}

document.getElementById('btn-desfazer').addEventListener('click', executarDesfazer);
document.getElementById('btn-refazer').addEventListener('click', executarRefazer);

document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (document.activeElement.tagName !== 'INPUT') {
            e.preventDefault();
            executarDesfazer();
        }
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        if (document.activeElement.tagName !== 'INPUT') {
            e.preventDefault();
            executarRefazer();
        }
    }
});

// =========================================
// AUTOMAÇÃO E INTERFACE
// =========================================
selectCategoria.addEventListener('change', () => {
    const ehSalario = selectCategoria.value === 'Salario';
    selectTipo.value = ehSalario ? 'entrada' : 'saida';

    const containerParc = document.getElementById('container-parcelamento');
    if (ehSalario) {
        containerParc.classList.add('oculto');
        document.getElementById('check-parcelado').checked = false;
        document.getElementById('opcoes-parcelas').classList.add('oculto');
    } else {
        containerParc.classList.remove('oculto');
    }
});

const checkParcelado = document.getElementById('check-parcelado');
const opcoesParcelas = document.getElementById('opcoes-parcelas');
const qtdParcelas = document.getElementById('qtd-parcelas');
const inputValor = document.getElementById('valor');
const previewParcela = document.getElementById('preview-parcela');

function atualizarPreviewParcela() {
    const val = parseFloat(inputValor.value);
    const qtd = parseInt(qtdParcelas.value, 10);
    if (checkParcelado.checked && val > 0 && qtd > 1) {
        const valorParcela = val / qtd;
        previewParcela.innerText = `(${qtd}x de ${formatarMoeda(valorParcela)})`;
    } else {
        previewParcela.innerText = '';
    }
}

checkParcelado.addEventListener('change', () => {
    if (checkParcelado.checked) {
        opcoesParcelas.classList.remove('oculto');
        atualizarPreviewParcela();
    } else {
        opcoesParcelas.classList.add('oculto');
    }
});

qtdParcelas.addEventListener('change', atualizarPreviewParcela);
inputValor.addEventListener('input', atualizarPreviewParcela);

function atualizarBarraUsuario() {
    const statusEl = document.getElementById('status-usuario');
    const btnEntrar = document.getElementById('btn-abrir-auth');
    const btnSair = document.getElementById('btn-sair');

    if (usuarioLogado) {
        statusEl.innerText = `🔒 ${usuarioLogado.nome}`;
        btnEntrar.classList.add('oculto');
        btnSair.classList.remove('oculto');
    } else {
        statusEl.innerText = 'Modo Visitante';
        btnEntrar.classList.remove('oculto');
        btnSair.classList.add('oculto');
    }
}

function atualizarInterface(animar = true) {
    listaTransacoes.innerHTML = '';
    const mesSelecionado = filtroMes.value;
    document.querySelectorAll('.label-mes-atual').forEach(el => el.innerText = mesSelecionado);

    let totalReceitas = 0;
    let totalDespesas = 0;

    const transacoesDoMes = transacoes.filter(item => item.mes === mesSelecionado);
    document.getElementById('contagem-itens').innerText = `${transacoesDoMes.length} ${transacoesDoMes.length === 1 ? 'item' : 'itens'}`;

    transacoesDoMes.forEach((item) => {
        const valorNum = Number(item.valor);
        if (item.tipo === 'entrada') totalReceitas += valorNum;
        else totalDespesas += valorNum;

        const corCat = CORES_CATEGORIAS[item.categoria] || '#94a3b8';
        const tr = document.createElement('tr');
        tr.classList.add(item.tipo === 'entrada' ? 'linha-entrada' : 'linha-saida');

        // Criação segura via DOM (textContent) para prevenir XSS em arquivos importados
        const tdDesc = document.createElement('td');
        tdDesc.textContent = item.descricao;

        const tdCat = document.createElement('td');
        const spanCat = document.createElement('span');
        spanCat.className = 'tag-categoria';
        spanCat.style.backgroundColor = corCat;
        spanCat.textContent = item.categoria;
        tdCat.appendChild(spanCat);

        const tdTipo = document.createElement('td');
        tdTipo.textContent = item.tipo === 'entrada' ? 'Entrada' : 'Saída';

        const tdValor = document.createElement('td');
        tdValor.textContent = formatarMoeda(valorNum);

        const tdAcao = document.createElement('td');
        tdAcao.setAttribute('data-html2canvas-ignore', 'true');
        const btnExcluir = document.createElement('button');
        btnExcluir.type = 'button';
        btnExcluir.className = 'btn-excluir';
        btnExcluir.textContent = 'Excluir';
        btnExcluir.addEventListener('click', () => removerTransacao(item.id));
        tdAcao.appendChild(btnExcluir);

        tr.append(tdDesc, tdCat, tdTipo, tdValor, tdAcao);
        listaTransacoes.appendChild(tr);
    });

    document.getElementById('total-receitas').innerText = formatarMoeda(totalReceitas);
    document.getElementById('total-despesas').innerText = formatarMoeda(totalDespesas);
    document.getElementById('saldo-atual').innerText = formatarMoeda(totalReceitas - totalDespesas);

    verificarSaudeFinanceira(totalReceitas, totalDespesas);
    renderizarGraficosResponsivos(mesSelecionado, animar);
}

function verificarSaudeFinanceira(receitas, despesas) {
    const elAlerta = document.getElementById('alerta-ods');
    const elMsg = document.getElementById('mensagem-alerta');

    if (receitas === 0 && despesas > 0) {
        elAlerta.classList.remove('oculto');
        elMsg.innerText = 'Você possui gastos previstos neste mês sem entradas registradas!';
        return;
    }

    if (receitas > 0) {
        const percentual = (despesas / receitas) * 100;
        if (percentual >= 100) {
            elAlerta.classList.remove('oculto');
            elMsg.innerText = `Perigo! Os gastos deste mês atingiram ${percentual.toFixed(1)}% da renda.`;
        } else if (percentual >= 70) {
            elAlerta.classList.remove('oculto');
            elMsg.innerText = `Atenção! Você comprometeu ${percentual.toFixed(1)}% da renda neste mês.`;
        } else {
            elAlerta.classList.add('oculto');
        }
    } else {
        elAlerta.classList.add('oculto');
    }
}

// =========================================
// GRÁFICOS COM CONTORNO RETRÔ DESENHADO
// =========================================
function renderizarGraficosResponsivos(mesSelecionado, animar) {
    const wrapperTorres = document.getElementById('wrapper-torres');
    const canvasTorres = document.getElementById('grafico-torres');
    const wrapperPizza = document.getElementById('wrapper-pizza');
    const canvasPizza = document.getElementById('grafico-pizza');

    if (!canvasTorres || !canvasPizza) return;

    canvasTorres.width = Math.max(280, wrapperTorres.clientWidth);
    canvasTorres.height = 250;

    canvasPizza.width = Math.max(280, wrapperPizza.clientWidth);
    canvasPizza.height = canvasPizza.width < 380 ? 300 : 250;

    if (animar) {
        animarGraficos(mesSelecionado, canvasTorres, canvasPizza);
    } else {
        desenharFrameTorres(mesSelecionado, canvasTorres, 1);
        desenharFramePizza(mesSelecionado, canvasPizza, 1);
    }
}

function animarGraficos(mesSelecionado, canvasTorres, canvasPizza) {
    const duracao = 550;
    const inicio = performance.now();

    function passo(agora) {
        const tempoPassado = agora - inicio;
        const progressoBruto = Math.min(tempoPassado / duracao, 1);
        const progresso = 1 - Math.pow(1 - progressoBruto, 3);

        desenharFrameTorres(mesSelecionado, canvasTorres, progresso);
        desenharFramePizza(mesSelecionado, canvasPizza, progresso);

        if (progressoBruto < 1) {
            requestAnimationFrame(passo);
        }
    }
    requestAnimationFrame(passo);
}

function desenharFrameTorres(mesSelecionado, canvas, progresso) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    areasTorresClicaveis = [];

    const dadosPorMes = {};
    transacoes.forEach(item => {
        if (!dadosPorMes[item.mes]) dadosPorMes[item.mes] = { gastos: 0, renda: 0 };
        if (item.tipo === 'saida') dadosPorMes[item.mes].gastos += Number(item.valor);
        else dadosPorMes[item.mes].renda += Number(item.valor);
    });

    let meses = Object.keys(dadosPorMes).sort();

    if (meses.length > 6) {
        let idx = meses.indexOf(mesSelecionado);
        if (idx === -1) idx = meses.length - 1;
        let inicio = Math.max(0, idx - 2);
        let fim = inicio + 6;
        if (fim > meses.length) {
            fim = meses.length;
            inicio = Math.max(0, fim - 6);
        }
        meses = meses.slice(inicio, fim);
    }

    if (meses.length === 0) {
        ctx.fillStyle = '#475569';
        ctx.font = 'bold 13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Lance um salário ou gasto para desenhar o gráfico', canvas.width / 2, canvas.height / 2);
        return;
    }

    const todosValores = meses.flatMap(m => [dadosPorMes[m].gastos, dadosPorMes[m].renda]);
    const maxValor = Math.max(...todosValores, 1);

    const areaAltura = canvas.height - 72;
    const larguraMaxima = Math.min(54, (canvas.width - 30) / meses.length - 16);
    const larguraBarra = Math.max(26, larguraMaxima);
    const espacamento = (canvas.width - (larguraBarra * meses.length)) / (meses.length + 1);
    const baseY = canvas.height - 32;

    meses.forEach((mes, i) => {
        const { gastos, renda } = dadosPorMes[mes];
        const x = espacamento + i * (larguraBarra + espacamento);
        const ultrapassouRenda = renda > 0 && gastos > renda;

        areasTorresClicaveis.push({
            mes: mes,
            x: x - 5,
            y: 10,
            largura: larguraBarra + 10,
            altura: canvas.height - 20
        });

        if (renda > 0) {
            const alturaRenda = (renda / maxValor) * areaAltura;
            const yRenda = baseY - alturaRenda;

            ctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
            ctx.beginPath();
            ctx.roundRect(x - 4, yRenda, larguraBarra + 8, alturaRenda, [6, 6, 0, 0]);
            ctx.fill();
        }

        if (gastos > 0) {
            const alturaFinal = (gastos / maxValor) * areaAltura;
            const alturaAtual = alturaFinal * progresso;
            const yGasto = baseY - alturaAtual;

            if (renda > 0) {
                ctx.fillStyle = ultrapassouRenda ? '#fb7185' : '#34d399';
            } else {
                ctx.fillStyle = mes === mesSelecionado ? '#2dd4bf' : '#94a3b8';
            }

            ctx.beginPath();
            ctx.roundRect(x, yGasto, larguraBarra, alturaAtual, [6, 6, 0, 0]);
            ctx.fill();

            ctx.lineWidth = mes === mesSelecionado ? 3 : 2;
            ctx.strokeStyle = '#1e293b';
            ctx.stroke();

            if (progresso > 0.6) {
                ctx.fillStyle = '#1e293b';
                ctx.font = 'bold 11px sans-serif';
                ctx.textAlign = 'center';
                const textoValor = gastos >= 1000 ? `R$${(gastos / 1000).toFixed(1)}k` : `R$${gastos.toFixed(0)}`;
                const posTextoY = (renda > 0 && Math.abs(gastos - renda) < maxValor * 0.1)
                    ? Math.min(yGasto, baseY - (renda / maxValor) * areaAltura) - 8
                    : yGasto - 6;
                ctx.fillText(textoValor, x + larguraBarra / 2, posTextoY);
            }
        } else if (renda > 0 && progresso > 0.6) {
            const yRenda = baseY - (renda / maxValor) * areaAltura;
            ctx.fillStyle = '#0f766e';
            ctx.font = 'bold 10px sans-serif';
            ctx.textAlign = 'center';
            const textoRenda = renda >= 1000 ? `R$${(renda / 1000).toFixed(1)}k` : `R$${renda.toFixed(0)}`;
            ctx.fillText(textoRenda, x + larguraBarra / 2, yRenda - 6);
        }

        if (renda > 0) {
            const yRenda = baseY - (renda / maxValor) * areaAltura;
            ctx.save();
            if (ultrapassouRenda) {
                ctx.beginPath();
                ctx.strokeStyle = '#ffffff';
                ctx.lineWidth = 4;
                ctx.moveTo(x - 6, yRenda);
                ctx.lineTo(x + larguraBarra + 6, yRenda);
                ctx.stroke();
            }

            ctx.beginPath();
            ctx.setLineDash([4, 3]);
            ctx.strokeStyle = ultrapassouRenda ? '#be123c' : '#0f766e';
            ctx.lineWidth = 2.5;
            ctx.moveTo(x - 6, yRenda);
            ctx.lineTo(x + larguraBarra + 6, yRenda);
            ctx.stroke();
            ctx.restore();
        }

        const partesMes = mes.split('-');
        const labelCurto = partesMes.length === 2 ? `${partesMes[1]}/${partesMes[0].slice(2)}` : mes;
        ctx.fillStyle = '#1e293b';
        ctx.font = mes === mesSelecionado ? 'bold 11px sans-serif' : '11px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(labelCurto, x + larguraBarra / 2, canvas.height - 12);
    });
}

const canvasTorresEl = document.getElementById('grafico-torres');
canvasTorresEl.addEventListener('mousemove', (e) => {
    const rect = canvasTorresEl.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    const sobreTorre = areasTorresClicaveis.some(area =>
        mouseX >= area.x && mouseX <= area.x + area.largura &&
        mouseY >= area.y && mouseY <= area.y + area.altura
    );
    canvasTorresEl.style.cursor = sobreTorre ? 'pointer' : 'default';
});

canvasTorresEl.addEventListener('click', (e) => {
    const rect = canvasTorresEl.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;

    const torreClicada = areasTorresClicaveis.find(area =>
        clickX >= area.x && clickX <= area.x + area.largura &&
        clickY >= area.y && clickY <= area.y + area.altura
    );

    if (torreClicada) {
        filtroMes.value = torreClicada.mes;
        mesLancamento.value = torreClicada.mes;
        atualizarInterface(true);
        document.getElementById('secao-extrato').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
});

function desenharFramePizza(mesSelecionado, canvas, progresso) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const gastosPorCat = {};
    let totalSaidas = 0;
    let totalEntradas = 0;

    transacoes.forEach(item => {
        if (item.mes === mesSelecionado) {
            const val = Number(item.valor);
            if (item.tipo === 'saida') {
                gastosPorCat[item.categoria] = (gastosPorCat[item.categoria] || 0) + val;
                totalSaidas += val;
            } else if (item.tipo === 'entrada') {
                totalEntradas += val;
            }
        }
    });

    if (totalSaidas === 0 && totalEntradas === 0) {
        ctx.fillStyle = '#475569';
        ctx.font = 'bold 13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Sem lançamentos neste mês', canvas.width / 2, canvas.height / 2);
        return;
    }

    const fatias = [];
    Object.keys(gastosPorCat).forEach(cat => {
        fatias.push({
            label: cat,
            valor: gastosPorCat[cat],
            cor: CORES_CATEGORIAS[cat] || '#94a3b8'
        });
    });

    const saldoLivre = totalEntradas - totalSaidas;
    if (saldoLivre > 0) {
        fatias.push({ label: 'Saldo Livre', valor: saldoLivre, cor: '#34d399' });
    }

    const baseTotal = Math.max(totalEntradas, totalSaidas);
    const modoRetratoPequeno = canvas.width < 380;
    const centroX = modoRetratoPequeno ? canvas.width / 2 : 105;
    const centroY = modoRetratoPequeno ? 95 : canvas.height / 2;
    const raio = modoRetratoPequeno ? 72 : 82;

    let anguloInicial = -Math.PI / 2;
    const anguloTotalAnimado = 2 * Math.PI * progresso;

    fatias.forEach((item, i) => {
        const anguloFatia = (item.valor / baseTotal) * anguloTotalAnimado;

        ctx.beginPath();
        ctx.moveTo(centroX, centroY);
        ctx.arc(centroX, centroY, raio, anguloInicial, anguloInicial + anguloFatia);
        ctx.closePath();
        ctx.fillStyle = item.cor;
        ctx.fill();

        ctx.lineWidth = 2;
        ctx.strokeStyle = '#1e293b';
        ctx.stroke();

        anguloInicial += anguloFatia;

        const percentual = ((item.valor / baseTotal) * 100).toFixed(0);
        if (modoRetratoPequeno) {
            const col = i % 2;
            const row = Math.floor(i / 2);
            const legX = 20 + col * (canvas.width / 2);
            const legY = 195 + row * 22;

            ctx.fillStyle = item.cor;
            ctx.fillRect(legX, legY - 9, 12, 12);
            ctx.strokeStyle = '#1e293b';
            ctx.lineWidth = 1.5;
            ctx.strokeRect(legX, legY - 9, 12, 12);

            ctx.fillStyle = '#1e293b';
            ctx.font = 'bold 11px sans-serif';
            ctx.textAlign = 'left';
            ctx.fillText(`${item.label} (${percentual}%)`, legX + 18, legY + 1);
        } else {
            const legendaY = 30 + i * 26;
            ctx.fillStyle = item.cor;
            ctx.fillRect(210, legendaY - 10, 14, 14);
            ctx.strokeStyle = '#1e293b';
            ctx.lineWidth = 1.5;
            ctx.strokeRect(210, legendaY - 10, 14, 14);

            ctx.fillStyle = '#1e293b';
            ctx.font = 'bold 12px sans-serif';
            ctx.textAlign = 'left';
            ctx.fillText(`${item.label} (${percentual}%)`, 232, legendaY + 2);
        }
    });
}

window.addEventListener('resize', () => {
    renderizarGraficosResponsivos(filtroMes.value, false);
});

// =========================================
// ADICIONAR E EXCLUIR
// =========================================
function adicionarMeses(mesAnoStr, mesesParaSomar) {
    const [anoStr, mesStr] = mesAnoStr.split('-');
    let ano = parseInt(anoStr, 10);
    let mes = parseInt(mesStr, 10) - 1 + mesesParaSomar;
    ano += Math.floor(mes / 12);
    mes = (mes % 12) + 1;
    return `${ano}-${String(mes).padStart(2, '0')}`;
}

formTransacao.addEventListener('submit', async (e) => {
    e.preventDefault();
    registrarEstadoAnterior();

    const descricaoBase = sanitizarTexto(document.getElementById('descricao').value);
    const valorTotal = parseFloat(document.getElementById('valor').value);
    const mesInicial = mesLancamento.value;
    const tipoSelecionado = selectTipo.value;
    const categoriaSelecionada = selectCategoria.value;
    const ehParcelado = checkParcelado.checked && tipoSelecionado === 'saida';

    if (ehParcelado) {
        const numParcelas = parseInt(qtdParcelas.value, 10);
        const valorParcelaBase = Math.floor((valorTotal / numParcelas) * 100) / 100;
        const diferencaCentavos = Number((valorTotal - (valorParcelaBase * numParcelas)).toFixed(2));

        for (let i = 0; i < numParcelas; i++) {
            const valorDestaParcela = i === 0
                ? Number((valorParcelaBase + diferencaCentavos).toFixed(2))
                : valorParcelaBase;

            const novaParcela = {
                id: Date.now() + i,
                descricao: `${descricaoBase} (${i + 1}/${numParcelas})`,
                valor: valorDestaParcela,
                mes: adicionarMeses(mesInicial, i),
                tipo: tipoSelecionado,
                categoria: categoriaSelecionada
            };

            transacoes.push(novaParcela);
            await salvarTransacaoNuvem(novaParcela);
        }
    } else {
        const novaTransacao = {
            id: Date.now(),
            descricao: descricaoBase,
            valor: valorTotal,
            mes: mesInicial,
            tipo: tipoSelecionado,
            categoria: categoriaSelecionada
        };

        transacoes.push(novaTransacao);
        await salvarTransacaoNuvem(novaTransacao);
    }

    filtroMes.value = mesInicial;
    document.getElementById('descricao').value = '';
    document.getElementById('valor').value = '';
    checkParcelado.checked = false;
    opcoesParcelas.classList.add('oculto');
    previewParcela.innerText = '';
    selectCategoria.value = 'Fatura';
    selectTipo.value = 'saida';
    document.getElementById('container-parcelamento').classList.remove('oculto');
    mesLancamento.value = mesInicial;

    atualizarInterface(true);
});

async function removerTransacao(id) {
    registrarEstadoAnterior();
    transacoes = transacoes.filter(item => item.id !== id);
    atualizarInterface(false);
    await excluirTransacaoNuvem(id);
}

filtroMes.addEventListener('change', () => {
    mesLancamento.value = filtroMes.value;
    atualizarInterface(true);
});

// =========================================
// CONTROLE DO PAINEL OFFLINE & BACKUP JSON
// =========================================
const modalOffline = document.getElementById('modal-offline');

function abrirModalOffline() {
    const statusModoEl = document.getElementById('status-modo-offline');
    const textoImportarEl = document.getElementById('texto-importar-offline');
    const blocoMigrarEl = document.getElementById('bloco-migrar-nuvem');

    if (usuarioLogado && verificarSessaoAtiva()) {
        statusModoEl.innerHTML = `Você está conectado como <strong>${usuarioLogado.nome}</strong>. Ao abrir um arquivo JSON aqui, ele será validado e salvo <strong>diretamente no seu banco de dados na nuvem</strong>.`;
        textoImportarEl.innerHTML = 'Selecione um arquivo <code>.json</code> para importar e sincronizar automaticamente na sua conta.';
        blocoMigrarEl.classList.add('oculto');
    } else {
        statusModoEl.innerHTML = 'Você está no <strong>Modo Visitante</strong>. Exporte um arquivo <code>.json</code> para guardar seus dados no dispositivo ou abra um backup anterior.';
        textoImportarEl.innerHTML = 'Carrega um arquivo <code>.json</code> válido para visualizar ou continuar editando localmente.';
        blocoMigrarEl.classList.remove('oculto');
    }

    modalOffline.classList.remove('oculto');
}

document.getElementById('btn-abrir-offline').addEventListener('click', abrirModalOffline);
document.getElementById('btn-fechar-offline').addEventListener('click', () => {
    modalOffline.classList.add('oculto');
});

document.getElementById('btn-offline-ir-login').addEventListener('click', () => {
    modalOffline.classList.add('oculto');
    abrirModalAuth('Entre ou crie uma conta para salvar os dados carregados diretamente na nuvem.', 'salvar');
});

// Exportar Backup JSON
document.getElementById('btn-exportar-json').addEventListener('click', () => {
    if (transacoes.length === 0) {
        alert('Não há lançamentos cadastrados para exportar ainda.');
        return;
    }

    const pacoteBackup = {
        app: 'CadernoFinanceiroRetro',
        versao: 1,
        exportadoEm: new Date().toISOString(),
        transacoes: transacoes.map(t => ({
            descricao: sanitizarTexto(t.descricao),
            valor: Number(t.valor),
            mes: t.mes,
            tipo: t.tipo,
            categoria: t.categoria
        }))
    };

    const conteudo = JSON.stringify(pacoteBackup, null, 2);
    const blob = new Blob([conteudo], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = url;
    link.download = `caderno_financeiro_backup_${filtroMes.value}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
});

// Importar Backup JSON com Validação e Sincronização Automática
document.getElementById('input-importar-json').addEventListener('change', (e) => {
    const arquivo = e.target.files[0];
    e.target.value = '';
    if (!arquivo) return;

    if (!arquivo.name.toLowerCase().endsWith('.json')) {
        alert('Por segurança, selecione apenas arquivos com extensão .json.');
        return;
    }

    if (arquivo.size > MAX_TAMANHO_JSON_BYTES) {
        alert('Arquivo muito grande. O limite máximo permitido é 2 MB.');
        return;
    }

    const leitor = new FileReader();
    leitor.onload = async (evento) => {
        try {
            const jsonAnalisado = JSON.parse(evento.target.result);
            const itensSeguros = validarESanitizarBackupJSON(jsonAnalisado);
            const mesclar = document.getElementById('check-mesclar-json').checked;

            registrarEstadoAnterior();

            if (mesclar) {
                transacoes = [...transacoes, ...itensSeguros];
            } else {
                transacoes = itensSeguros;
            }

            const mesesOrdenados = [...new Set(transacoes.map(t => t.mes))].sort();
            if (mesesOrdenados.length > 0 && !mesesOrdenados.includes(filtroMes.value)) {
                const ultimoMes = mesesOrdenados[mesesOrdenados.length - 1];
                filtroMes.value = ultimoMes;
                mesLancamento.value = ultimoMes;
            }

            persistirDadosLocais();
            atualizarInterface(true);
            modalOffline.classList.add('oculto');

            if (usuarioLogado && verificarSessaoAtiva()) {
                const sincronizou = await sincronizarListaCompletaNuvem();
                if (sincronizou) {
                    alert(`✅ ${itensSeguros.length} lançamento(s) carregado(s) e salvo(s) diretamente no banco de dados da sua conta!`);
                } else {
                    alert('⚠️ Os dados foram carregados na tela, mas houve falha ao conectar com a nuvem. Clique em "Sincronizar" para tentar novamente.');
                }
            } else {
                alert(`✅ ${itensSeguros.length} lançamento(s) carregado(s) no Modo Offline! Quando quiser salvar na nuvem, basta entrar na sua conta.`);
            }
        } catch (erro) {
            alert(`❌ Falha ao abrir arquivo: ${erro.message || 'Arquivo JSON inválido ou corrompido.'}`);
        }
    };

    leitor.onerror = () => {
        alert('❌ Não foi possível ler o arquivo selecionado.');
    };

    leitor.readAsText(arquivo, 'UTF-8');
});

// =========================================
// CONTROLE DE LOGIN / CADASTRO REAL NO SUPABASE
// =========================================
const modalAuth = document.getElementById('modal-auth');
const formLogin = document.getElementById('form-login');
const formCadastro = document.getElementById('form-cadastro');
const abaLogin = document.getElementById('aba-login');
const abaCadastro = document.getElementById('aba-cadastro');

function abrirModalAuth(motivoTexto, acao) {
    acaoPendente = acao;
    document.getElementById('aviso-motivo-auth').innerText = motivoTexto;
    modalAuth.classList.remove('oculto');
}

document.getElementById('btn-abrir-auth').addEventListener('click', () => {
    abrirModalAuth('Entre ou cadastre-se para sincronizar seus lançamentos na nuvem.', null);
});

document.getElementById('btn-fechar-modal').addEventListener('click', () => {
    modalAuth.classList.add('oculto');
});

abaLogin.addEventListener('click', () => {
    abaLogin.classList.add('ativa');
    abaCadastro.classList.remove('ativa');
    formLogin.classList.remove('oculto');
    formCadastro.classList.add('oculto');
});

abaCadastro.addEventListener('click', () => {
    abaCadastro.classList.add('ativa');
    abaLogin.classList.remove('ativa');
    formCadastro.classList.remove('oculto');
    formLogin.classList.add('oculto');
});

formCadastro.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nome = sanitizarTexto(document.getElementById('cad-nome').value);
    const email = document.getElementById('cad-email').value.trim();
    const senha = document.getElementById('cad-senha').value;

    try {
        const resposta = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
            method: 'POST',
            headers: { 'apikey': SUPABASE_KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password: senha, data: { nome } })
        });

        const dados = await resposta.json();
        if (!resposta.ok) {
            alert('Erro ao cadastrar: ' + (dados.msg || dados.error_description || 'Verifique os dados.'));
            return;
        }

        usuarioLogado = {
            id: dados.user.id,
            email: dados.user.email,
            nome: nome,
            access_token: dados.access_token,
            expira_em: Date.now() + (TEMPO_SESSAO_MINUTOS * 60 * 1000)
        };
        sessionStorage.setItem('verde_usuario_logado', JSON.stringify(usuarioLogado));

        for (const item of transacoes) {
            await salvarTransacaoNuvem(item);
        }
        sessionStorage.removeItem('verde_dados_visitante');

        finalizarAutenticacao();
    } catch (err) {
        alert('Erro de conexão ao tentar cadastrar.');
    }
});

formLogin.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const senha = document.getElementById('login-senha').value;

    try {
        const resposta = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
            method: 'POST',
            headers: { 'apikey': SUPABASE_KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password: senha })
        });

        const dados = await resposta.json();
        if (!resposta.ok) {
            alert('E-mail ou senha incorretos.');
            return;
        }

        usuarioLogado = {
            id: dados.user.id,
            email: dados.user.email,
            nome: dados.user.user_metadata?.nome || email.split('@')[0],
            access_token: dados.access_token,
            expira_em: Date.now() + (TEMPO_SESSAO_MINUTOS * 60 * 1000)
        };
        sessionStorage.setItem('verde_usuario_logado', JSON.stringify(usuarioLogado));

        const dadosVisitante = JSON.parse(sessionStorage.getItem('verde_dados_visitante')) || [];
        for (const item of dadosVisitante) {
            await salvarTransacaoNuvem(item);
        }
        sessionStorage.removeItem('verde_dados_visitante');

        await carregarTransacoes();
        finalizarAutenticacao();
    } catch (err) {
        alert('Erro de conexão ao fazer login.');
    }
});

function finalizarAutenticacao() {
    modalAuth.classList.add('oculto');
    atualizarBarraUsuario();
    atualizarInterface(true);

    if (acaoPendente === 'salvar') {
        alert(`Dados sincronizados na nuvem para ${usuarioLogado.nome}!`);
    } else if (acaoPendente === 'pdf') {
        gerarPDF();
    }
    acaoPendente = null;
}

document.getElementById('btn-sair').addEventListener('click', async () => {
    sessionStorage.removeItem('verde_usuario_logado');
    usuarioLogado = null;
    pilhaDesfazer = [];
    pilhaRefazer = [];
    atualizarBotoesHistorico();
    atualizarBarraUsuario();
    await carregarTransacoes();
});

// =========================================
// BOTÕES DE SINCRONIZAR E PDF
// =========================================
document.getElementById('btn-salvar-conta').addEventListener('click', async () => {
    if (!usuarioLogado || !verificarSessaoAtiva()) {
        abrirModalAuth('Entre ou crie sua conta para salvar seus lançamentos na nuvem:', 'salvar');
    } else {
        await sincronizarListaCompletaNuvem();
        alert(`Lançamentos sincronizados na nuvem de ${usuarioLogado.nome}!`);
    }
});

document.getElementById('btn-gerar-pdf').addEventListener('click', () => {
    if (!usuarioLogado || !verificarSessaoAtiva()) {
        abrirModalAuth('Entre ou crie uma conta rápida para exportar o relatório em PDF:', 'pdf');
    } else {
        gerarPDF();
    }
});

async function gerarPDF() {
    if (typeof html2pdf === 'undefined') {
        window.print();
        return;
    }

    const elemento = document.getElementById('area-impressao-pdf');

    elemento.classList.add('modo-impressao-pdf');
    renderizarGraficosResponsivos(filtroMes.value, false);

    const alturaConteudo = elemento.scrollHeight;
    const escalaAjustada = alturaConteudo > 740 ? Math.max(1.1, 1.8 * (740 / alturaConteudo)) : 1.8;

    const opcoes = {
        margin: 8,
        filename: `Caderno_Financeiro_${filtroMes.value}.pdf`,
        image: { type: 'jpeg', quality: 0.98 },
        html2canvas: {
            scale: escalaAjustada,
            useCORS: true,
            scrollY: 0
        },
        jsPDF: {
            unit: 'mm',
            format: 'a4',
            orientation: 'landscape'
        },
        pagebreak: { mode: 'avoid-all' }
    };

    try {
        await html2pdf().set(opcoes).from(elemento).save();
    } finally {
        elemento.classList.remove('modo-impressao-pdf');
        renderizarGraficosResponsivos(filtroMes.value, false);
    }
}

// Inicialização
verificarSessaoAtiva();
atualizarBarraUsuario();
atualizarBotoesHistorico();
carregarTransacoes();

