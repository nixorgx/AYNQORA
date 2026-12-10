/** Explicit, human-reviewed product strings; no translation API or user data sent out. */
export const LOCALES=Object.freeze(['es','en','pt','fr']);
const labels={es:'Español',en:'English',pt:'Português',fr:'Français'};
const entries=[
// Shared navigation and controls
['Inicio','Home','Início','Accueil'],
['Resumen','Overview','Resumo','Vue d’ensemble'],
['Resumen financiero','Financial overview','Resumo financeiro','Vue financière'],
['Solicitudes de cobro','Payment requests','Solicitações de cobrança','Demandes de paiement'],
['Enviar pago','Send payment','Enviar pagamento','Envoyer un paiement'],
['Escanear QR','Scan QR','Ler QR','Scanner un QR'],
['Movimientos','Transactions','Transações','Transactions'],
['Billetera','Wallet','Carteira','Portefeuille'],
['Comercio','Business','Comércio','Commerce'],
['Comercios','Businesses','Comércios','Commerces'],
['Mi negocio','My business','Meu negócio','Mon commerce'],
['Mi panel','Dashboard','Meu painel','Tableau de bord'],
['Iniciar sesión','Sign in','Entrar','Connexion'],
['Crear cuenta','Create account','Criar conta','Créer un compte'],
['Cerrar sesión','Sign out','Sair','Déconnexion'],
['Salir','Sign out','Sair','Quitter'],
['Volver al sitio','Back to site','Voltar ao site','Retour au site'],
['Abrir billetera','Open wallet','Abrir carteira','Ouvrir le portefeuille'],
['Explorar plataforma','Explore platform','Explorar plataforma','Explorer la plateforme'],
['Explorar AYNQORA','Explore AYNQORA','Explorar AYNQORA','Explorer AYNQORA'],
['Explorar sin iniciar sesión','Explore without signing in','Explorar sem entrar','Explorer sans connexion'],
['Descubre cómo funciona','Discover how it works','Saiba como funciona','Découvrir le fonctionnement'],
['Ver todas','See all','Ver todas','Tout voir'],
['Ver todos','See all','Ver todos','Tout voir'],
['Ver','View','Ver','Voir'],
['Actualizar','Refresh','Atualizar','Actualiser'],
['Copiar','Copy','Copiar','Copier'],
['Copiar dirección','Copy address','Copiar endereço','Copier l’adresse'],
['Copiar enlace SEP-7','Copy payment link','Copiar link de pagamento','Copier le lien de paiement'],
['Guardar comercio','Save business','Salvar negócio','Enregistrer le commerce'],
['Consultar billetera','View wallet','Consultar carteira','Consulter le portefeuille'],
['Conectar extensión','Connect wallet','Conectar carteira','Connecter le portefeuille'],
['Desvincular','Unlink','Desvincular','Dissocier'],
['Verificar','Verify','Verificar','Vérifier'],
['Registrarse','Register','Cadastrar-se','S’inscrire'],
['Regístrate','Sign up','Cadastre-se','S’inscrire'],
['Acceso a la plataforma','Platform access','Acesso à plataforma','Accès à la plateforme'],
['Bienvenido de nuevo','Welcome back','Boas-vindas de volta','Bon retour'],
['Crea tu cuenta','Create your account','Crie sua conta','Créez votre compte'],
['Recuperar contraseña','Reset password','Recuperar senha','Réinitialiser le mot de passe'],
['Establecer nueva contraseña','Set new password','Definir nova senha','Définir un nouveau mot de passe'],
['Enviar enlace','Send link','Enviar link','Envoyer le lien'],
['Actualizar contraseña','Update password','Atualizar senha','Mettre à jour le mot de passe'],
['Contraseña','Password','Senha','Mot de passe'],
['Contraseña nueva','New password','Nova senha','Nouveau mot de passe'],
['Confirmar contraseña','Confirm password','Confirmar senha','Confirmer le mot de passe'],
['Correo electrónico','Email address','E-mail','Adresse e-mail'],
['¿Olvidaste tu contraseña?','Forgot your password?','Esqueceu a senha?','Mot de passe oublié ?'],
['¿Todavía no tienes cuenta?','New to AYNQORA?','Ainda não tem conta?','Pas encore de compte ?'],
['¿Ya tienes cuenta?','Already have an account?','Já tem conta?','Déjà un compte ?'],
['Inicia sesión','Sign in','Entrar','Se connecter'],
['Volver a iniciar sesión','Back to sign in','Voltar ao login','Retour à la connexion'],
['o continúa con','or continue with','ou continue com','ou continuer avec'],
['Continuar con Google','Continue with Google','Continuar com Google','Continuer avec Google'],
['Procesando...','Processing...','Processando...','Traitement...'],
['Tu espacio AYNQORA','Your AYNQORA account','Sua conta AYNQORA','Votre compte AYNQORA'],
['El control de tus pagos, en un solo lugar.','Your payments, all in one place.','Seus pagamentos em um só lugar.','Vos paiements, au même endroit.'],
['Accede a tus herramientas de cobro y pagos.','Access your payments and collections.','Acesse seus pagamentos e cobranças.','Accédez à vos paiements et encaissements.'],
['Un espacio personal para gestionar tus operaciones en Stellar.','Your own space for Stellar transactions.','Seu espaço para transações Stellar.','Votre espace pour vos transactions Stellar.'],
['Te enviaremos un enlace para restablecer tu contraseña.','We will email you a password reset link.','Enviaremos um link para redefinir sua senha.','Nous vous enverrons un lien de réinitialisation.'],
['Introduce una contraseña nueva para proteger tu cuenta.','Enter a new password to secure your account.','Digite uma nova senha para proteger sua conta.','Saisissez un nouveau mot de passe pour protéger votre compte.'],
// Marketing
['Pagos digitales, conexiones reales','Digital payments, real connections','Pagamentos digitais, conexões reais','Paiements numériques, liens réels'],
['Tus pagos,','Your payments,','Seus pagamentos,','Vos paiements,'],
['sin fronteras.','without borders.','sem fronteiras.','sans frontières.'],
['Flujo de cobro intuitivo','Intuitive payment requests','Cobrança intuitiva','Encaissement intuitif'],
['Operaciones verificables','Verifiable transactions','Transações verificáveis','Transactions vérifiables'],
['Pagos con Stellar','Payments with Stellar','Pagamentos com Stellar','Paiements avec Stellar'],
['Tu centro de pagos','Your payment hub','Seu centro de pagamentos','Votre centre de paiement'],
['Una forma más clara','A clearer way','Uma forma mais clara','Une façon plus claire'],
['de mover valor.','to move value.','de movimentar valor.','de transférer de la valeur.'],
['Solicita','Request','Solicite','Demandez'],
['Comparte','Share','Compartilhe','Partagez'],
['Verifica','Verify','Verifique','Vérifiez'],
['Qué puedes hacer','What you can do','O que você pode fazer','Ce que vous pouvez faire'],
['Todo lo importante, en un solo lugar.','Everything you need, in one place.','Tudo o que importa em um só lugar.','L’essentiel au même endroit.'],
['Solicita pagos','Request payments','Solicitar pagamentos','Demander des paiements'],
['Enviar dinero','Send money','Enviar dinheiro','Envoyer de l’argent'],
['Comprueba cada movimiento','Track every payment','Acompanhe cada pagamento','Suivre chaque paiement'],
['Construida para una red abierta.','Built for an open network.','Feita para uma rede aberta.','Conçue pour un réseau ouvert.'],
['Transparencia desde el inicio','Transparency from day one','Transparência desde o início','Transparence dès le départ'],
['Cómo funciona','How it works','Como funciona','Fonctionnement'],
['Diseñado para comercios','Built for businesses','Feito para comércios','Conçu pour les commerces'],
['Una experiencia sencilla','A simpler experience','Uma experiência simples','Une expérience simple'],
// Dashboard
['Tu espacio financiero','Your financial space','Seu espaço financeiro','Votre espace financier'],
['Cobrar','Request payment','Cobrar','Encaisser'],
['Enviar','Send','Enviar','Envoyer'],
['Crear solicitud de pago','Create payment request','Criar solicitação de pagamento','Créer une demande de paiement'],
['Transferir con firma de tu billetera','Wallet-approved transfers','Transferir com assinatura da carteira','Transfert autorisé par votre portefeuille'],
['Activos en cuenta','Account assets','Ativos na conta','Actifs du compte'],
['Pagos recientes','Recent payments','Pagamentos recentes','Paiements récents'],
['Solicitudes guardadas','Saved requests','Solicitações salvas','Demandes enregistrées'],
['Movimientos recientes','Recent transactions','Transações recentes','Transactions récentes'],
['Mis solicitudes','My payment requests','Minhas solicitações','Mes demandes'],
['Saldo de la cuenta','Account balance','Saldo da conta','Solde du compte'],
['Sin billetera vinculada','No wallet linked','Nenhuma carteira vinculada','Aucun portefeuille lié'],
['Administrar billetera','Manage wallet','Gerenciar carteira','Gérer le portefeuille'],
['Vincular billetera','Link wallet','Vincular carteira','Associer le portefeuille'],
['Sin movimientos disponibles','No transactions yet','Nenhuma transação','Aucune transaction'],
['Sin solicitudes guardadas','No saved requests','Nenhuma solicitação salva','Aucune demande enregistrée'],
['Todavia no hay datos','No data yet','Ainda não há dados','Aucune donnée'],
['Cobros','Payment requests','Cobranças','Encaissements'],
['Solicitudes de pago','Payment requests','Solicitações de pagamento','Demandes de paiement'],
['Nueva solicitud','New request','Nova solicitação','Nouvelle demande'],
['Dirección de destino','Destination address','Endereço de destino','Adresse de destination'],
['Monto','Amount','Valor','Montant'],
['Activo','Asset','Ativo','Actif'],
['Concepto','Description','Descrição','Motif'],
['Crear solicitud de cobro','Create payment request','Criar solicitação de cobrança','Créer une demande de paiement'],
['Sin solicitudes todavía','No requests yet','Ainda não há solicitações','Aucune demande pour le moment'],
['Pendiente','Pending','Pendente','En attente'],
['Pago verificado','Payment verified','Pagamento verificado','Paiement vérifié'],
['Verificado','Verified','Verificado','Vérifié'],
['Red','Network','Rede','Réseau'],
['Estado','Status','Status','Statut'],
['Referencia','Reference','Referência','Référence'],
['Solicitud de cobro','Payment request','Solicitação de cobrança','Demande de paiement'],
['Preparando QR...','Preparing QR...','Preparando QR...','Préparation du QR...'],
['Enviar un pago','Send a payment','Enviar pagamento','Envoyer un paiement'],
['Transferencias','Transfers','Transferências','Virements'],
['Datos de la transferencia','Transfer details','Detalhes da transferência','Détails du transfert'],
['Destinatario (G...)','Recipient (G...)','Destinatário (G...)','Destinataire (G...)'],
['Memo opcional','Optional memo','Memo opcional','Mémo facultatif'],
['Revisar transferencia','Review transfer','Revisar transferência','Vérifier le transfert'],
['Revisa antes de firmar','Review before signing','Revise antes de assinar','Vérifiez avant de signer'],
['Firmar y enviar con Varial','Sign and send with Varial','Assinar e enviar com Varial','Signer et envoyer avec Varial'],
['Abrir SEP-7','Open in wallet','Abrir na carteira','Ouvrir dans le portefeuille'],
['Sin balances consultados','No balances found','Nenhum saldo encontrado','Aucun solde trouvé'],
['Tu cuenta en Stellar','Your Stellar account','Sua conta Stellar','Votre compte Stellar'],
['Dirección de consulta','Wallet address','Endereço da carteira','Adresse du portefeuille'],
['Solo lectura','Read only','Somente leitura','Lecture seule'],
['Activos disponibles','Available assets','Ativos disponíveis','Actifs disponibles'],
['Ver en Explorer','View on explorer','Ver no explorador','Voir sur l’explorateur'],
['Actividad','Activity','Atividade','Activité'],
['Pagos registrados en la red','Payments on the network','Pagamentos na rede','Paiements sur le réseau'],
['Mi negocio','My business','Meu negócio','Mon commerce'],
['Perfil comercial','Business profile','Perfil comercial','Profil commercial'],
['Nombre del negocio','Business name','Nome do negócio','Nom du commerce'],
['Conciliación','Reconciliation','Conciliação','Rapprochement'],
['Sin conexión','No connection','Sem conexão','Aucune connexion'],
['Activar cámara','Open camera','Ativar câmera','Activer la caméra'],
['Detener cámara','Stop camera','Parar câmera','Arrêter la caméra'],
['Leer solicitud Stellar','Read Stellar payment','Ler pagamento Stellar','Lire un paiement Stellar'],
['Importar imagen QR','Import QR image','Importar imagem QR','Importer une image QR'],
['O pegar el enlace SEP-7','Or paste a SEP-7 link','Ou colar o link SEP-7','Ou coller le lien SEP-7'],
['Revisar solicitud','Review payment','Revisar pagamento','Vérifier le paiement'],
['Escanear un pago','Scan a payment','Ler um pagamento','Scanner un paiement'],
['Testnet','Testnet','Testnet','Testnet'],
['Stellar Testnet','Stellar Testnet','Stellar Testnet','Stellar Testnet'],
['Stellar Mainnet','Stellar Mainnet','Stellar Mainnet','Stellar Mainnet'],
['Red conectada: Stellar Testnet.','Connected network: Stellar Testnet.','Rede conectada: Stellar Testnet.','Réseau connectée : Stellar Testnet.'],
["AYNQORA es una plataforma que simplifica cómo las personas y los negocios solicitan, envían y verifican pagos utilizando la red Stellar.","AYNQORA makes it easier for people and businesses to request, send and verify payments on the Stellar network.","A AYNQORA simplifica como pessoas e empresas solicitam, enviam e verificam pagamentos na rede Stellar.","AYNQORA simplifie la demande, l’envoi et la vérification des paiements sur le réseau Stellar."],
["Crea solicitudes, compártelas y comprueba el pago desde un mismo lugar.","Create requests, share them and verify each payment in one place.","Crie solicitações, compartilhe-as e verifique pagamentos em um só lugar.","Créez et partagez des demandes puis vérifiez les paiements au même endroit."],
["Solicitudes · Billeteras · Confirmaciones","Requests · Wallets · Confirmations","Solicitações · Carteiras · Confirmações","Demandes · Portefeuilles · Confirmations"],
["Herramientas pensadas para simplificar cobros y transferencias sin complicar la experiencia.","Tools designed to make payments and transfers straightforward.","Ferramentas feitas para simplificar cobranças e transferências.","Des outils pensés pour simplifier les paiements et les transferts."],
["Crea solicitudes de cobro con un importe, un concepto y un enlace o código QR compatible con Stellar.","Create payment requests with an amount, description and Stellar-compatible link or QR code.","Crie cobranças com valor, descrição e link ou QR compatível com Stellar.","Créez des demandes avec un montant, un motif et un lien ou QR compatible Stellar."],
["Prepara una transferencia y revisa sus detalles en una billetera compatible antes de autorizarla.","Prepare a transfer and review its details in a compatible wallet before approving it.","Prepare uma transferência e confira os detalhes na carteira antes de autorizar.","Préparez un transfert et vérifiez ses détails dans votre portefeuille avant de l’autoriser."],
["Consulta actividad y saldos publicados en Stellar Testnet; revisa operaciones confirmadas mediante su identificador.","View Stellar Testnet balances and activity; verify confirmed payments by transaction ID.","Consulte saldos e movimentações na Stellar Testnet e verifique transações confirmadas.","Consultez soldes et activité Stellar Testnet et vérifiez les transactions confirmées."],
["De la solicitud al comprobante.","From request to receipt.","Da solicitação ao comprovante.","De la demande au reçu."],
["Un proceso directo para personas y negocios que quieren comprender cada operación.","A clear process for people and businesses that want to understand each payment.","Um processo claro para pessoas e empresas acompanharem cada pagamento.","Un processus clair pour comprendre chaque paiement."],
["Conecta tu billetera","Connect your wallet","Conecte sua carteira","Connectez votre portefeuille"],
["Vincula tu dirección pública para consultar saldos y preparar cobros con Stellar.","Link your public address to view balances and request payments on Stellar.","Vincule seu endereço público para consultar saldos e solicitar pagamentos Stellar.","Associez votre adresse publique pour consulter les soldes et demander des paiements."],
["Crea o prepara un pago","Create or prepare a payment","Crie ou prepare um pagamento","Créez ou préparez un paiement"],
["Genera una solicitud o abre una operación para que tu billetera la autorice.","Generate a payment request or prepare a transaction for wallet approval.","Gere uma solicitação ou prepare uma transação para aprovação na carteira.","Générez une demande ou préparez une transaction à approuver dans le portefeuille."],
["Confirma en la red","Confirm on the network","Confirme na rede","Confirmez sur le réseau"],
["Verifica la transacción en Stellar y consulta sus datos comprobables.","Verify the transaction on Stellar and review its on-chain record.","Verifique a transação na Stellar e consulte seus dados on-chain.","Vérifiez la transaction sur Stellar et consultez les informations sur la blockchain."],
["AYNQORA conecta solicitudes, QR y movimientos con Stellar. Las transferencias habilitadas operan en Testnet, con activos sin valor monetario.","AYNQORA connects requests, QR codes and transfers with Stellar. Available transfers use Testnet assets with no monetary value.","A AYNQORA conecta cobranças, QR e transações à Stellar. As transferências disponíveis usam ativos Testnet sem valor monetário.","AYNQORA relie demandes, codes QR et transferts à Stellar. Les transferts disponibles utilisent des actifs Testnet sans valeur monétaire."],
["Solicitudes de cobro, billetera de consulta y movimientos de Stellar Testnet, accesibles con tu sesión.","Payment requests, wallet lookup and Stellar Testnet transactions, accessible with your account.","Cobranças, consulta de carteira e transações Stellar Testnet com sua conta.","Demandes de paiement, consultation de portefeuille et transactions Stellar Testnet dans votre compte."],
["Herramientas listas para ti","Your payment tools","Suas ferramentas de pagamento","Vos outils de paiement"],
["Un panel enfocado en tus operaciones.","A workspace built around your transactions.","Um painel focado em suas transações.","Un espace centré sur vos transactions."],
["El servicio de cuentas no está disponible en este momento.","Account sign-in is temporarily unavailable.","O acesso à conta está temporariamente indisponível.","La connexion au compte est temporairement indisponible."],
["El espacio público está disponible sin registrarte.","You can still use the public workspace.","Você ainda pode usar o espaço público.","Vous pouvez toujours utiliser l’espace public."],
["Entrar a AYNQORA Testnet","Open AYNQORA Testnet","Abrir AYNQORA Testnet","Ouvrir AYNQORA Testnet"],
["Abrir AYNQORA","Open AYNQORA","Abrir AYNQORA","Ouvrir AYNQORA"],
["Solicitar un pago","Request a payment","Solicitar um pagamento","Demander un paiement"],
["Conocer el producto","Explore the product","Conhecer o produto","Découvrir le produit"],
["Ir a cobros","Go to payment requests","Ir para cobranças","Accéder aux demandes"],
["Ir a envíos","Go to transfers","Ir para envios","Accéder aux transferts"],
["Ver movimientos","View transactions","Ver transações","Voir les transactions"],
["Consultar cuenta de la red pública","View live public network account","Consultar conta da rede pública","Consulter un compte du réseau public"],
["Consultar Mainnet","Check Mainnet","Consultar Mainnet","Consulter Mainnet"],
["Activo nativo de Stellar","Stellar native asset","Ativo nativo Stellar","Actif natif Stellar"],
["Vincula una dirección pública para ver tus datos.","Link a public address to view your account.","Vincule um endereço público para consultar sua conta.","Associez une adresse publique pour consulter votre compte."],
["No uses fondos reales ni claves secretas.","Do not use real funds or secret keys.","Não use fundos reais ou chaves secretas.","N’utilisez pas de fonds réels ni de clés secrètes."],
];
const map = new Map(entries.map(([es,en,pt,fr])=>[es,{en,pt,fr}]));
const localeKey='aynqora_language';
export function getLanguage(storage=globalThis.localStorage){
  try {const v=storage?.getItem(localeKey);if(LOCALES.includes(v))return v;} catch{}
  const detected=String(globalThis.window?.navigator?.language||'es').toLowerCase().slice(0,2);
  return LOCALES.includes(detected)?detected:'es';
}
export function setLanguage(lang,storage=globalThis.localStorage){
  const selected=LOCALES.includes(lang)?lang:'es';
  try {storage?.setItem(localeKey,selected);} catch{}
  return selected;
}
export function localeOptions(selected){return LOCALES.map(v=>`<option value="${v}" ${v===selected?'selected':''}>${labels[v]}</option>`).join('');}
export function i18n(phrase,locale='es'){
  if(locale==='es')return phrase;
  return map.get(String(phrase))?.[locale] || phrase;
}
export function applyLanguage(root,locale){
  if(!root||!LOCALES.includes(locale))return;
  if (globalThis.document?.documentElement) globalThis.document.documentElement.lang=locale;
  if(locale==='es'||typeof globalThis.document?.createTreeWalker!=='function')return;
  const walker=globalThis.document.createTreeWalker(root,4);
  let node;
  while((node=walker.nextNode())) {
    if(['SCRIPT','STYLE','TEXTAREA','CODE'].includes(node.parentElement?.tagName))continue;
    const raw=node.nodeValue||'';const plain=raw.trim();
    if(!plain)continue;
    let translated=i18n(plain,locale);
    if(translated===plain&&plain.startsWith('Hola, '))translated=`${{en:'Hello, ',pt:'Olá, ',fr:'Bonjour, '}[locale]}${plain.slice(6)}`;
    if(translated!==plain){const first=raw.indexOf(plain);node.nodeValue=raw.slice(0,first)+translated+raw.slice(first+plain.length);}
  }
  for(const el of root.querySelectorAll?.('[placeholder],[aria-label],[title]')||[]) {
    for(const attr of ['placeholder','aria-label','title']) {
      const value=el.getAttribute(attr);
      if(value){const next=i18n(value,locale);if(next!==value)el.setAttribute(attr,next);}
    }
  }
}
