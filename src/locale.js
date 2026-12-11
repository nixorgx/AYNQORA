import { extraEntries } from './locale-extra.js';

export const LOCALES=Object.freeze(['es','en','pt','fr']);
const labels={es:'Español',en:'English',pt:'Português',fr:'Français'};
const entries=[
["DECIDE TU DISEÑO","CHOOSE YOUR DESIGN","ESCOLHA SEU DESIGN","CHOISISSEZ VOTRE STYLE"],
["Personaliza tu tarjeta","Personalize your card","Personalize seu cartão","Personnalisez votre carte"],
["Elige tu diseño","Choose your design","Escolha seu design","Choisissez votre style"],
["Seis estilos, una misma identidad. Cambiar la apariencia no modifica tu número AYNQORA, tu dirección Stellar ni tu QR.","Six styles, one identity. Changing appearance never changes your AYNQORA number, Stellar address, or QR.","Seis estilos, uma identidade. Mudar a aparência não altera seu número AYNQORA, endereço Stellar ou QR.","Six styles, une seule identité. Changer le design ne modifie ni votre numéro AYNQORA, ni votre adresse Stellar, ni votre QR."],
["Diseño vinculado a tu cuenta","Design saved to your account","Design salvo na sua conta","Style enregistré sur votre compte"],
["Guardando...","Saving...","Salvando...","Enregistrement..."],
["Vista previa","Preview","Prévia","Aperçu"],
["Tu diseño elegido se guarda en Supabase y se mostrará al volver a entrar.","Your chosen design is saved in Supabase and appears when you sign in again.","Seu design escolhido é salvo no Supabase e aparecerá quando você entrar novamente.","Votre style est enregistré dans Supabase et réapparaît lors de votre prochaine connexion."],
["El diseño seleccionado se guardará al obtener tu tarjeta virtual.","Your selected design will be saved when you issue your virtual card.","O design selecionado será salvo ao emitir seu cartão virtual.","Le style choisi sera enregistré lors de la création de votre carte virtuelle."],
["Explora los diseños. Inicia sesión para guardar tu elección.","Explore the styles. Sign in to save your choice.","Explore os designs. Entre para salvar sua escolha.","Explorez les styles. Connectez-vous pour enregistrer votre choix."],
["Original","Original","Original","Original"],
["Azul profundo y turquesa","Deep navy and turquoise","Azul profundo e turquesa","Bleu marine profond et turquoise"],
["Océano","Ocean","Oceano","Océan"],
["Ondas turquesa con reflejos dorados","Turquoise waves with golden highlights","Ondas turquesa com reflexos dourados","Vagues turquoise aux reflets dorés"],
["Perla","Pearl","Pérola","Perle"],
["Marfil elegante con detalles teal","Elegant ivory with teal accents","Marfim elegante com detalhes verde-azulados","Ivoire élégant aux accents turquoise"],
["Aurora","Aurora","Aurora","Aurore"],
["Azul nocturno con luces violetas","Midnight blue with violet lights","Azul noturno com luzes violeta","Bleu nuit aux reflets violets"],
["Ónix","Onyx","Ônix","Onyx"],
["Grafito oscuro y acentos metálicos","Dark graphite with metallic accents","Grafite escuro com detalhes metálicos","Graphite foncé aux accents métalliques"],
["Esmeralda","Emerald","Esmeralda","Émeraude"],
["Verde profundo y oro sutil","Deep emerald green with subtle gold","Verde profundo com dourado sutil","Vert profond aux touches dorées"],
["Selector de diseños de tarjeta virtual","Virtual card design picker","Seletor de design do cartão virtual","Sélecteur de style de carte virtuelle"],
["Diseños disponibles","Available designs","Designs disponíveis","Styles disponibles"],
["Recibir QR","Receive QR","Receber QR","Recevoir par QR"],
["Pagar con QR","Pay by QR","Pagar por QR","Payer par QR"],
["Recibir con QR","Receive with QR","Receber com QR","Recevoir avec QR"],
["Comparte tu QR permanente o crea un cobro con un monto y una referencia verificable.","Share your permanent QR or create a request with an amount and verifiable reference.","Compartilhe seu QR permanente ou crie uma cobrança com valor e referência verificável.","Partagez votre QR permanent ou créez une demande avec montant et référence vérifiable."],
["Tu QR de recepción","Your receive QR","Seu QR de recebimento","Votre QR de réception"],
["Listo para compartir","Ready to share","Pronto para compartilhar","Prêt à partager"],
["Preparando tu QR...","Preparing your QR...","Preparando seu QR...","Préparation de votre QR..."],
["Tu AYNQORA ID","Your AYNQORA ID","Seu AYNQORA ID","Votre identifiant AYNQORA"],
["Tu dirección Stellar","Your Stellar address","Seu endereço Stellar","Votre adresse Stellar"],
["Compartir","Share","Compartilhar","Partager"],
["Descargar QR","Download QR","Baixar QR","Télécharger le QR"],
["Copiar enlace","Copy link","Copiar link","Copier le lien"],
["Este QR permanece disponible. La persona que lo abra podrá introducir el monto y revisar el destinatario antes de pagar.","This QR stays available. The sender can enter an amount and verify the recipient before paying.","Este QR permanece disponível. Quem abrir poderá inserir o valor e verificar o destinatário antes de pagar.","Ce QR reste disponible. Le payeur peut saisir le montant et vérifier le destinataire avant de payer."],
["Tu QR aparecerá aquí","Your QR will appear here","Seu QR aparecerá aqui","Votre QR apparaîtra ici"],
["Vincula una billetera para generar automáticamente tu QR de recepción.","Link a wallet to generate your receive QR automatically.","Vincule uma carteira para gerar seu QR de recebimento automaticamente.","Associez un portefeuille pour générer automatiquement votre QR de réception."],
["Cobro con importe","Payment request with amount","Cobrança com valor","Demande de paiement avec montant"],
["Crear QR de cobro","Create a payment QR","Criar QR de cobrança","Créer un QR de paiement"],
["Indica un importe y crearemos una solicitud SEP-7 con una referencia única para comprobar el pago.","Enter an amount to create a SEP-7 request with a unique payment reference.","Informe um valor para criar uma solicitação SEP-7 com referência única de pagamento.","Saisissez un montant pour créer une demande SEP-7 avec une référence de paiement unique."],
["Concepto (opcional)","Note (optional)","Descrição (opcional)","Motif (facultatif)"],
["Generar QR de cobro","Generate payment QR","Gerar QR de cobrança","Générer le QR de paiement"],
["Creando solicitud...","Creating request...","Criando solicitação...","Création de la demande..."],
["Ver mis solicitudes","View my requests","Ver minhas solicitações","Voir mes demandes"],
["Ningún cobro se marca como pagado hasta confirmar la transacción en Stellar.","No payment is marked paid until it is confirmed on Stellar.","Nenhuma cobrança é marcada como paga antes da confirmação na Stellar.","Aucun paiement n’est marqué comme réglé avant confirmation sur Stellar."],
["Pago por QR","QR payment","Pagamento por QR","Paiement par QR"],
["Revisa la cuenta receptora y prepara una transferencia con tu billetera Stellar.","Check the receiving account and prepare a transfer with your Stellar wallet.","Confira a conta destinatária e prepare uma transferência com sua carteira Stellar.","Vérifiez le compte destinataire et préparez un virement avec votre portefeuille Stellar."],
["Enviar XLM","Send XLM","Enviar XLM","Envoyer des XLM"],
["La dirección del QR no es válida.","The QR address is invalid.","O endereço do QR é inválido.","L’adresse du QR est invalide."],
["Comprueba la dirección antes de firmar. Esta operación es de prueba y requiere aprobación de la billetera remitente.","Check the address before signing. This is a test transaction and requires sender wallet approval.","Confira o endereço antes de assinar. Esta é uma operação de teste e precisa da aprovação da carteira remetente.","Vérifiez l’adresse avant de signer. Cette transaction de test exige l’approbation du portefeuille expéditeur."],
["Pagos","Payments","Pagamentos","Paiements"],
["Escanea una tarjeta AYNQORA o un QR Stellar SEP-7. Revisarás los datos antes de autorizar cualquier envío.","Scan an AYNQORA card or Stellar SEP-7 QR. Review the details before authorizing a transfer.","Escaneie um cartão AYNQORA ou QR Stellar SEP-7. Revise os dados antes de autorizar o envio.","Scannez une carte AYNQORA ou un QR Stellar SEP-7. Vérifiez les détails avant d’autoriser l’envoi."],
["Escaneo rápido","Quick scan","Leitura rápida","Scan rapide"],
["Apunta la cámara al código","Point your camera at the code","Aponte a câmera para o código","Pointez l’appareil photo vers le code"],
["La lectura comienza después de aceptar el permiso de cámara. No enviamos imágenes a un servidor.","Scanning starts once camera access is granted. Images are not uploaded to a server.","A leitura começa após autorizar a câmera. As imagens não são enviadas a um servidor.","Le scan commence après autorisation de la caméra. Les images ne sont pas envoyées à un serveur."],
["Escaneando...","Scanning...","Escaneando...","Scan en cours..."],
["Detener","Stop","Parar","Arrêter"],
["AYNQORA reconoce identificadores de tarjeta, enlaces de billetera y solicitudes SEP-7 de Testnet.","AYNQORA recognizes card IDs, wallet payment links and Testnet SEP-7 requests.","AYNQORA reconhece IDs de cartão, links de carteira e solicitações SEP-7 de Testnet.","AYNQORA reconnaît les identifiants de carte, les liens de portefeuille et les demandes SEP-7 Testnet."],
["Otras formas de pagar","Other ways to pay","Outras formas de pagar","Autres moyens de payer"],
["Importar o pegar","Import or paste","Importar ou colar","Importer ou coller"],
["Seleccionar una imagen QR","Choose a QR image","Selecionar imagem QR","Choisir une image QR"],
["La imagen se lee directamente en tu dispositivo. Al seleccionarla se procesa automáticamente.","The image is read on your device and processed automatically when selected.","A imagem é lida no dispositivo e processada automaticamente após a seleção.","L’image est lue sur votre appareil et traitée automatiquement après sélection."],
["Enlace o número AYNQORA","Link or AYNQORA number","Link ou número AYNQORA","Lien ou numéro AYNQORA"],
["Verifica el destino, el importe y la red. La firma en Varial sigue siendo obligatoria para enviar XLM.","Check the destination, amount and network. A Varial signature is still required to send XLM.","Confira destino, valor e rede. A assinatura Varial continua obrigatória para enviar XLM.","Vérifiez la destination, le montant et le réseau. La signature Varial reste obligatoire pour envoyer des XLM."],
["Compartir QR","Share QR","Compartilhar QR","Partager le QR"],
["Escanear o abrir un pago","Scan or open a payment","Escanear ou abrir um pagamento","Scanner ou ouvrir un paiement"],
["Copiar ID","Copy ID","Copiar ID","Copier l’identifiant"],
["Recibir pago","Receive payment","Receber pagamento","Recevoir un paiement"],
['Lee un QR SEP-7 o una tarjeta AYNQORA mediante cámara, imagen o enlace; revisa los datos antes de pagar.','Scan a SEP-7 QR or AYNQORA card with your camera, an image, or a link; check the details before paying.','Leia um QR SEP-7 ou cartão AYNQORA pela câmera, imagem ou link; confira os dados antes de pagar.','Scannez un QR SEP-7 ou une carte AYNQORA avec la caméra, une image ou un lien ; vérifiez les détails avant de payer.'],
['O pegar el enlace SEP-7 o de la tarjeta','Or paste a SEP-7 or card link','Ou cole o link SEP-7 ou do cartão','Ou collez le lien SEP-7 ou de la carte'],
['Tu identificador único para recibir pagos','Your unique ID to receive payments','Seu identificador único para receber pagamentos','Votre identifiant unique pour recevoir des paiements'],
['Tarjeta virtual','Virtual card','Cartão virtual','Carte virtuelle'],
['UNA TARJETA POR USUARIO','ONE CARD PER USER','UM CARTÃO POR USUÁRIO','UNE CARTE PAR UTILISATEUR'],
['Una identidad. Una sola tarjeta.','One identity. One card.','Uma identidade. Um único cartão.','Une identité. Une seule carte.'],
['Tu tarjeta está lista','Your card is ready','Seu cartão está pronto','Votre carte est prête'],
['OBTENER TARJETA VIRTUAL','GET VIRTUAL CARD','OBTER CARTÃO VIRTUAL','OBTENIR MA CARTE VIRTUELLE'],
['Emitiendo tarjeta...','Issuing card...','Emitindo cartão...','Émission de la carte...'],
['Consultando la tarjeta de tu cuenta...','Checking your card...','Consultando seu cartão...','Recherche de votre carte...'],
['Vincular billetera','Link wallet','Vincular carteira','Lier un portefeuille'],
['Copiar número','Copy number','Copiar número','Copier le numéro'],
['Copiar enlace de pago','Copy payment link','Copiar link de pagamento','Copier le lien de paiement'],
['Destino de los pagos','Payment destination','Destino dos pagamentos','Destination des paiements'],
['Dirección que quedará asociada','Address to be linked','Endereço que será vinculado','Adresse à associer'],
['IDENTIFICADOR DE PAGO','PAYMENT IDENTIFIER','IDENTIFICADOR DE PAGAMENTO','IDENTIFIANT DE PAIEMENT'],
['TITULAR','HOLDER','TITULAR','TITULAIRE'],
['RED','NETWORK','REDE','RÉSEAU'],
['Comparte tu tarjeta','Share your card','Compartilhe seu cartão','Partagez votre carte'],
['Ver enlace de cobro','Open payment link','Abrir link de cobrança','Ouvrir le lien de paiement'],
['Buscar destinatario','Find recipient','Buscar destinatário','Rechercher le destinataire'],
['Número de tarjeta AYNQORA (opcional)','AYNQORA card number (optional)','Número do cartão AYNQORA (opcional)','Numéro de carte AYNQORA (facultatif)'],
['Preparar transferencia','Prepare transfer','Preparar transferência','Préparer le virement'],
['Pagar con AYNQORA','Pay with AYNQORA','Pagar com AYNQORA','Payer avec AYNQORA'],
['Consultando el destinatario...','Finding recipient...','Buscando destinatário...','Recherche du destinataire...'],
['Dirección Stellar que recibirá el pago','Stellar address receiving the payment','Endereço Stellar que receberá o pagamento','Adresse Stellar qui recevra le paiement'],
['Monto en XLM de Testnet','Amount in Testnet XLM','Valor em XLM de Testnet','Montant en XLM Testnet'],
['Tu identidad pública para recibir pagos sin compartir una dirección Stellar extensa.','Your public payment identity without sharing a long Stellar address.','Sua identidade pública para receber pagamentos sem compartilhar um endereço Stellar longo.','Votre identité publique pour recevoir des paiements sans partager une longue adresse Stellar.'],
['Tu AYNQORA ID identifica una dirección pública Stellar Testnet. Puedes compartirlo o recibir pagos por su QR. Nunca contiene claves secretas ni sirve para retirar fondos sin la firma de la billetera.','Your AYNQORA ID points to a public Stellar Testnet address. Share it or accept payments with its QR. It contains no secret keys and cannot authorize spending without a wallet signature.','Seu AYNQORA ID identifica um endereço público Stellar Testnet. Compartilhe-o ou receba pagamentos com seu QR. Não contém chaves secretas e não autoriza saques sem assinatura da carteira.','Votre identifiant AYNQORA désigne une adresse publique Stellar Testnet. Partagez-le ou recevez via son QR. Il ne contient aucune clé secrète et ne permet pas de dépenser sans signature du portefeuille.'],
['Inicia sesión para obtener una tarjeta virtual permanente.','Sign in to obtain a permanent virtual card.','Entre para obter um cartão virtual permanente.','Connectez-vous pour obtenir une carte virtuelle permanente.'],
['Esta tarjeta ya fue emitida. El identificador es permanente y el botón de emisión no vuelve a estar disponible.','This card has already been issued. Its identifier is permanent and the issue button will not reappear.','Este cartão já foi emitido. Seu identificador é permanente e o botão de emissão não aparecerá novamente.','Cette carte a déjà été émise. Son identifiant est permanent et le bouton de création ne réapparaîtra pas.'],
['La dirección se fijó al emitir la tarjeta. Si cambias de billetera en el panel, esta tarjeta seguirá recibiendo en su dirección original.','The address was fixed when the card was issued. Changing wallets in the dashboard does not change its payment destination.','O endereço foi fixado ao emitir o cartão. Trocar a carteira no painel não altera o destino dos pagamentos.','L’adresse a été fixée à l’émission. Changer de portefeuille dans le tableau de bord ne change pas la destination des paiements.'],
['Antes de emitirla debes vincular tu dirección pública Stellar Testnet.','Link your public Stellar Testnet address before issuing the card.','Vincule seu endereço público Stellar Testnet antes de emitir o cartão.','Associez votre adresse publique Stellar Testnet avant de créer la carte.'],
['Emite la tarjeta solo para una dirección que controles. Vincularla no demuestra por sí solo su propiedad. El número y el destino quedarán fijos tras la emisión.','Only issue a card for an address you control. Linking does not prove ownership. The identifier and destination are fixed after issuance.','Emita o cartão apenas para um endereço sob seu controle. Vinculá-lo não prova propriedade. O identificador e o destino ficam fixos.','Ne créez une carte que pour une adresse que vous contrôlez. L’association ne prouve pas la propriété. Le numéro et la destination restent fixes.'],
['AYNQORA Card no es una tarjeta bancaria. Los pagos de esta versión son únicamente de Stellar Testnet, sin valor monetario. El código secreto adicional todavía no está habilitado; los pagos requieren firma en Varial.','AYNQORA Card is not a bank card. This version supports only valueless Stellar Testnet payments. An extra secret code is not yet available; payments require a Varial signature.','AYNQORA Card não é um cartão bancário. Esta versão usa apenas Stellar Testnet sem valor monetário. O código secreto adicional ainda não está disponível; os pagamentos exigem assinatura no Varial.','AYNQORA Card n’est pas une carte bancaire. Cette version fonctionne uniquement sur Stellar Testnet sans valeur monétaire. Le code secret supplémentaire n’est pas encore disponible; les paiements exigent une signature Varial.'],
['Este QR abre el pago por AYNQORA ID. El destinatario no necesita compartir ningún código secreto.','This QR opens payment by AYNQORA ID. The recipient never needs to share a secret code.','Este QR abre o pagamento por AYNQORA ID. O destinatário não precisa compartilhar código secreto.','Ce QR ouvre un paiement par identifiant AYNQORA. Le destinataire n’a pas à partager de code secret.'],
['La tarjeta aparecerá aquí después de emitirla y seguirá disponible al iniciar sesión de nuevo.','Your card will appear here once issued and remain available after you sign in again.','Seu cartão aparecerá aqui após a emissão e continuará disponível quando você entrar novamente.','Votre carte apparaîtra ici après sa création et restera disponible lors de vos prochaines connexions.'],
['También puedes pagar utilizando el identificador público de otra persona, sin solicitar su código secreto.','You can also pay using someone’s public ID without asking for their secret code.','Você também pode pagar usando o ID público de outra pessoa sem pedir seu código secreto.','Vous pouvez aussi payer avec l’identifiant public d’une autre personne sans lui demander de code secret.'],
['Introduce un monto y autoriza el pago desde tu billetera Stellar Testnet.','Enter an amount and authorize the payment from your Stellar Testnet wallet.','Digite um valor e autorize o pagamento com sua carteira Stellar Testnet.','Saisissez un montant et autorisez le paiement depuis votre portefeuille Stellar Testnet.'],
['Antes de enviar, verifica la dirección de destino y firma la operación en tu billetera. AYNQORA nunca necesita tu clave privada.','Check the destination and sign the transaction with your wallet before sending. AYNQORA never needs your private key.','Confira o destino e assine a transação em sua carteira antes de enviar. AYNQORA nunca precisa de sua chave privada.','Vérifiez l’adresse et signez avec votre portefeuille avant d’envoyer. AYNQORA ne demande jamais votre clé privée.'],
['Añadir fondos de prueba','Add Testnet funds','Adicionar fundos de teste','Ajouter des fonds de test'],
['XLM de Testnet','Testnet XLM','XLM de teste','XLM de test'],
['Solicitar XLM gratis','Get free test XLM','Solicitar XLM de teste','Obtenir des XLM de test'],
['Activando cuenta...','Activating account...','Ativando conta...','Activation du compte...'],
['Actualizar saldo','Refresh balance','Atualizar saldo','Actualiser le solde'],
['Cuenta activa','Account active','Conta ativa','Compte actif'],
['Friendbot activa una cuenta nueva con XLM sin valor monetario. Las cuentas que ya existen no pueden recargarse con Friendbot.','Friendbot activates a new account with test XLM. Existing accounts cannot be topped up with Friendbot.','O Friendbot ativa uma nova conta com XLM de teste. Contas existentes não podem ser recarregadas pelo Friendbot.','Friendbot active un nouveau compte avec des XLM de test. Les comptes existants ne peuvent pas être rechargés par Friendbot.'],
['Primero vincula una dirección pública Stellar en Billetera.','First link a public Stellar address in Wallet.','Primeiro vincule um endereço público Stellar na carteira.','Associez d’abord une adresse publique Stellar dans Portefeuille.'],
['Para solicitar fondos, inicia sesión y vincula esta dirección a tu cuenta.','Sign in and link this address to your account to request test funds.','Entre e vincule este endereço à sua conta para solicitar fundos de teste.','Connectez-vous et associez cette adresse à votre compte pour demander des fonds de test.'],
['Para recibir XLM de otra cuenta, comparte tu dirección pública G... Nunca introduzcas claves secretas ni frases de recuperación.','To receive XLM from another wallet, share only your G... public address. Never enter secret keys or recovery phrases.','Para receber XLM de outra carteira, compartilhe apenas seu endereço público G... Nunca informe chaves secretas ou frases de recuperação.','Pour recevoir des XLM d’un autre portefeuille, partagez seulement votre adresse publique G... Ne saisissez jamais de clés secrètes ni de phrases de récupération.'],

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
const allEntries=[...entries,...extraEntries];
const map = new Map(allEntries.map(([es,en,pt,fr])=>[es,{en,pt,fr}]));
const normalize=(value)=>String(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' ').trim();
const normalizedMap=new Map(allEntries.map(([es,en,pt,fr])=>[normalize(es),{en,pt,fr}]));
const lookup=(phrase)=>map.get(phrase)||normalizedMap.get(normalize(phrase));
const localeTags={es:'es-BO',en:'en-US',pt:'pt-BR',fr:'fr-FR'};
export const localeTag=(locale)=>localeTags[locale]||localeTags.es;
// Anchored patterns for UI-generated text. Never translate addresses, amounts, memos or identifiers.
const dynamicMessages=[
  [/^Hola, (.+)$/u, (m,l)=>({en:'Hello, ',pt:'Olá, ',fr:'Bonjour, '}[l]+m[1])],
  [/^Cuenta: (.+)$/u, (m,l)=>({en:'Account: ',pt:'Conta: ',fr:'Compte : '}[l]+m[1])],
  [/^(\d+) registradas$/u,(m,l)=>m[1]+({en:' registered',pt:' registradas',fr:' enregistrées'}[l])],
  [/^(\d+) movimientos consultados$/u,(m,l)=>m[1]+({en:' transactions retrieved',pt:' movimentações consultadas',fr:' transactions consultées'}[l])],
  [/^Ver comprobante: (.+)$/u,(m,l)=>({en:'View receipt: ',pt:'Ver comprovante: ',fr:'Voir le justificatif : '}[l]+m[1])],
  [/^Emisor: (.+)$/u,(m,l)=>({en:'Issuer: ',pt:'Emissor: ',fr:'Émetteur : '}[l]+m[1])],
  [/^([A-Z0-9]{1,12})\s*·\s*activo emitido$/u,(m,l)=>m[1]+' · '+i18n('activo emitido',l)],
  [/^Billetera remitente: (.+)\. Solo se permiten cuentas de destino activas en Testnet\.$/u,(m,l)=>i18n('Billetera remitente:',l)+' '+(m[1]==='no vinculada'?i18n(m[1],l):m[1])+'. '+i18n('Solo se permiten cuentas de destino activas en Testnet.',l)],
  [/^No se pudo consultar (Stellar|Mainnet) \((\d{3})\)\.$/u,(m,l)=>i18n('No se pudo consultar '+m[1]+'.',l).replace(/\.$/,'')+' ('+m[2]+').'],
  [/^Enviar (.+) XLM de Testnet a (G[A-Z2-7]{55})\? Debes confirmar la firma en Varial\.$/u,(m,l)=>({
    en:'Send '+m[1]+' Testnet XLM to '+m[2]+'? You must confirm the signature in Varial.',
    pt:'Enviar '+m[1]+' XLM da Testnet para '+m[2]+'? Você deve confirmar a assinatura na Varial.',
    fr:'Envoyer '+m[1]+' XLM Testnet à '+m[2]+' ? Vous devez confirmer la signature dans Varial.'
  }[l])]
];
const externalErrors=new Map([
  ['invalid login credentials','Credenciales incorrectas.'],
  ['email not confirmed','Confirma tu correo electrónico antes de iniciar sesión.'],
  ['user already registered','Ya existe una cuenta con ese correo electrónico.'],
  ['email rate limit exceeded','Demasiados intentos. Intenta nuevamente más tarde.'],
  ['too many requests','Demasiados intentos. Intenta nuevamente más tarde.'],
  ['failed to fetch','No hay conexión. Comprueba tu conexión a internet.'],
  ['networkerror when attempting to fetch resource.','No hay conexión. Comprueba tu conexión a internet.'],
  ['permission denied','Permiso de cámara denegado.'],
  ['permission dismissed','Permiso de cámara denegado.']
]);
// Keep owned/recognized messages in their canonical form so changing locale can retranslate them.
// Unknown third-party diagnostics are replaced by a contextual, translatable message.
export function errorMessage(error,fallback='No se pudo completar la operación.'){
  const raw=String(error?.message||'').trim();
  if(error?.name==='NotAllowedError')return fallback==='Cámara no disponible.'?'Permiso de cámara denegado.':fallback;
  const known=externalErrors.get(raw.toLowerCase());
  if(known)return known==='Permiso de cámara denegado.'&&fallback!=='Cámara no disponible.'?fallback:known;
  if(lookup(raw)||dynamicMessages.some(([pattern])=>pattern.test(raw)))return raw;
  return fallback;
}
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
  if(locale==='es'||!LOCALES.includes(locale))return phrase;
  const value=String(phrase);
  const direct=lookup(value)?.[locale];
  if(direct!==undefined)return direct;
  for(const [pattern,render] of dynamicMessages){
    const match=value.match(pattern);if(match)return render(match,locale);
  }
  return phrase;
}
export function applyLanguage(root,locale){
  if(!root||!LOCALES.includes(locale))return;
  if (globalThis.document?.documentElement) globalThis.document.documentElement.lang=locale;
  const meta=globalThis.document?.querySelector?.('meta[name="description"]');
  meta?.setAttribute?.('content',i18n('AYNQORA: cobros con QR, pagos Stellar y transacciones verificables.',locale));
  if(locale==='es'||typeof globalThis.document?.createTreeWalker!=='function')return;
  const walker=globalThis.document.createTreeWalker(root,4);
  let node;
  while((node=walker.nextNode())) {
    if(['SCRIPT','STYLE','TEXTAREA','CODE'].includes(node.parentElement?.tagName)||node.parentElement?.closest?.('[translate="no"]'))continue;
    const raw=node.nodeValue||'';const plain=raw.trim();
    if(!plain)continue;
    const translated=i18n(plain,locale);
    if(translated!==plain){const first=raw.indexOf(plain);node.nodeValue=raw.slice(0,first)+translated+raw.slice(first+plain.length);}
  }
  for(const el of root.querySelectorAll?.('[placeholder],[aria-label],[title],[alt]')||[]) {
    if(el.closest?.('[translate="no"]'))continue;
    for(const attr of ['placeholder','aria-label','title','alt']) {
      const value=el.getAttribute(attr);
      if(value){const next=i18n(value,locale);if(next!==value)el.setAttribute(attr,next);}
    }
  }
}
