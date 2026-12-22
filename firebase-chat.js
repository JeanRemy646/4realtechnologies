import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getAuth, onAuthStateChanged, signInAnonymously, signOut, sendSignInLinkToEmail, isSignInWithEmailLink, signInWithEmailLink } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { getFirestore, collection, doc, addDoc, getDoc, getDocs, onSnapshot, orderBy, query, limit, serverTimestamp, setDoc, Timestamp, where, writeBatch } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

(() => {
    const config = window.CHAT_FIREBASE_CONFIG;
    const $ = (id) => document.getElementById(id);
    const overlay = $('chatOverlay');
    const chatWindow = $('chatWindow');
    const transcript = $('chatTranscript');
    const messageInput = $('chatMessageInput');
    const setupNotice = $('chatSetupNotice');
    const statusText = $('chatStatus');
    const statusDot = $('chatStatusDot');
    const conversationStorageKey = 'portfolio-chat-conversation';
    const visitorNameStorageKey = 'portfolio-chat-visitor-name';
    const adminEmailStorageKey = 'portfolio-chat-admin-email-link';
    const adminUid = 'fATJr8Y2g1cEfg0NyV0k078XPEX2';
    const unreadByConversation = new Map();
    const lastInboxMessage = new Map();
    let app;
    let auth;
    let db;
    let currentUser = null;
    let currentConversation = null;
    let isAdmin = false;
    let connectionPromise = null;
    let inboxUnsubscribe = null;
    let messagesUnsubscribe = null;
    let presenceUnsubscribe = null;
    let presenceTimer = null;
    let inboxConversations = [];
    let inboxFilter = 'all';

    function setStatus(message, online) {
        statusText.textContent = message;
        statusDot.classList.toggle('online', Boolean(online));
    }

    function setNotice(message) {
        setupNotice.textContent = message;
        setupNotice.hidden = !message;
    }

    function setUnreadCount() {
        const total = Array.from(unreadByConversation.values()).reduce((sum, value) => sum + value, 0);
        const badge = $('chatUnread');
        badge.textContent = total > 99 ? '99+' : String(total);
        badge.hidden = total === 0;
        $('chatLauncher').setAttribute('aria-label', total ? `Open chat, ${total} unread messages` : 'Open chat');
    }

    function notifyIncoming(title, body, tag) {
        if ('Notification' in window && Notification.permission === 'granted') {
            new Notification(title, { body, tag });
        }
    }

    function messageDate(value) {
        if (!value) return null;
        if (typeof value.toDate === 'function') return value.toDate();
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? null : date;
    }

    function appendMessage(message) {
        const empty = transcript.querySelector('.chat-empty');
        if (empty) empty.remove();
        if (transcript.querySelector(`[data-message-id="${message.id}"]`)) return;

        const article = document.createElement('article');
        article.className = `chat-message${message.senderUid === currentUser.uid ? ' mine' : ''}`;
        article.dataset.messageId = message.id;

        const text = document.createElement('p');
        text.textContent = message.body;
        article.appendChild(text);

        const date = messageDate(message.createdAt);
        if (date) {
            const time = document.createElement('time');
            time.dateTime = date.toISOString();
            time.textContent = new Intl.DateTimeFormat(undefined, {
                hour: 'numeric',
                minute: '2-digit'
            }).format(date);
            article.appendChild(time);
        }

        transcript.appendChild(article);
        transcript.scrollTop = transcript.scrollHeight;
    }

    function renderMessages(messages) {
        transcript.replaceChildren();
        if (!messages.length) {
            const empty = document.createElement('p');
            empty.className = 'chat-empty';
            empty.textContent = isAdmin
                ? currentConversation ? 'Say hello to start this conversation.' : 'Select a conversation to view its messages.'
                : 'Choose a suggested topic or write a message to start a conversation.';
            transcript.appendChild(empty);
            return;
        }
        messages.forEach(appendMessage);
    }

    function renderInbox() {
        const list = $('chatConversationList');
        const search = $('chatInboxSearch').value.trim().toLowerCase();
        const visible = inboxConversations.filter((conversation) => {
            const name = conversation.visitorName || 'Visitor';
            const preview = conversation.lastMessage || '';
            const unread = unreadByConversation.get(conversation.id) || 0;
            return (!search || `${name} ${preview}`.toLowerCase().includes(search))
                && (inboxFilter !== 'unread' || unread > 0);
        });

        $('chatInboxCount').textContent = `(${inboxConversations.length})`;
        list.replaceChildren();
        visible.forEach((conversation) => {
            const unread = unreadByConversation.get(conversation.id) || 0;
            const name = conversation.visitorName || 'Visitor';
            const button = document.createElement('button');
            button.type = 'button';
            button.className = `chat-conversation${currentConversation && currentConversation.id === conversation.id ? ' selected' : ''}`;

            const avatar = document.createElement('span');
            avatar.className = 'chat-conversation-avatar';
            avatar.textContent = name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'V';

            const details = document.createElement('span');
            details.className = 'chat-conversation-details';
            const meta = document.createElement('span');
            meta.className = 'chat-conversation-meta';
            const title = document.createElement('span');
            title.className = 'block truncate text-sm font-semibold text-white';
            title.textContent = name;
            const activity = messageDate(conversation.lastActivity);
            if (activity) {
                const date = document.createElement('time');
                date.className = 'chat-conversation-date';
                date.dateTime = activity.toISOString();
                date.textContent = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(activity);
                meta.append(title, date);
            } else {
                meta.appendChild(title);
            }

            const preview = document.createElement('span');
            preview.className = 'chat-conversation-preview block truncate mt-1 text-xs text-gray-400';
            preview.textContent = conversation.lastMessage
                ? `${conversation.lastSenderUid === currentUser.uid ? 'You: ' : ''}${conversation.lastMessage}`
                : 'No messages yet';
            details.append(meta, preview);

            if (unread) {
                const badge = document.createElement('span');
                badge.className = 'chat-conversation-unread';
                badge.textContent = unread > 99 ? '99+' : String(unread);
                badge.setAttribute('aria-label', `${unread} unread messages`);
                details.appendChild(badge);
            }

            button.append(avatar, details);
            button.addEventListener('click', () => openConversation(conversation));
            list.appendChild(button);
        });

        if (!visible.length) {
            const empty = document.createElement('p');
            empty.className = 'px-4 py-6 text-xs text-gray-500';
            empty.textContent = inboxConversations.length ? 'No matches. Try another search or filter.' : 'New conversations will show up here.';
            list.appendChild(empty);
        }
    }

    function subscribeToMessages(conversationId) {
        if (messagesUnsubscribe) messagesUnsubscribe();
        const messagesQuery = query(
            collection(db, 'conversations', conversationId, 'messages'),
            orderBy('createdAt', 'desc'),
            limit(500)
        );
        let initialSnapshot = true;
        messagesUnsubscribe = onSnapshot(messagesQuery, (snapshot) => {
            if (!initialSnapshot && !isAdmin) {
                snapshot.docChanges().forEach((change) => {
                    if (change.type !== 'added') return;
                    const message = { id: change.doc.id, ...change.doc.data() };
                    if (message.senderUid === currentUser.uid) return;
                    if (!overlay.classList.contains('is-open')) {
                        unreadByConversation.set(conversationId, (unreadByConversation.get(conversationId) || 0) + 1);
                        setUnreadCount();
                    }
                    notifyIncoming('New reply from Remy', message.body, `chat-${conversationId}`);
                });
            }
            const messages = snapshot.docs
                .map((messageDoc) => ({ id: messageDoc.id, ...messageDoc.data() }))
                .reverse();
            renderMessages(messages);
            initialSnapshot = false;
        }, (error) => {
            setNotice(`Live messages are unavailable: ${error.message}`);
        });
    }

    function subscribeToInbox() {
        if (inboxUnsubscribe) inboxUnsubscribe();
        const conversationsQuery = query(
            collection(db, 'conversations'),
            orderBy('lastActivity', 'desc'),
            limit(100)
        );
        let initialSnapshot = true;
        inboxUnsubscribe = onSnapshot(conversationsQuery, (snapshot) => {
            const conversations = snapshot.docs.map((conversationDoc) => ({
                id: conversationDoc.id,
                ...conversationDoc.data()
            }));

            if (!initialSnapshot) {
                snapshot.docChanges().forEach((change) => {
                    const conversation = { id: change.doc.id, ...change.doc.data() };
                    const messageId = conversation.lastMessageId || '';
                    const previousMessageId = lastInboxMessage.get(conversation.id) || '';
                    if (messageId && messageId !== previousMessageId && conversation.lastSenderUid && conversation.lastSenderUid !== currentUser.uid) {
                        const isOpenThread = currentConversation
                            && currentConversation.id === conversation.id
                            && overlay.classList.contains('is-open');
                        if (!isOpenThread) {
                            unreadByConversation.set(conversation.id, (unreadByConversation.get(conversation.id) || 0) + 1);
                            setUnreadCount();
                            notifyIncoming(
                                `New message from ${conversation.visitorName || 'a visitor'}`,
                                conversation.lastMessage || 'Open your inbox to read the message.',
                                `chat-${conversation.id}`
                            );
                        }
                    }
                    lastInboxMessage.set(conversation.id, messageId);
                });
            } else {
                conversations.forEach((conversation) => {
                    lastInboxMessage.set(conversation.id, conversation.lastMessageId || '');
                });
            }

            inboxConversations = conversations;
            renderInbox();
            if (!conversations.length) {
                currentConversation = null;
                $('chatThreadTitle').textContent = 'Your inbox is ready';
                $('chatThreadSubtitle').textContent = 'Visitor messages will appear here.';
                $('chatSend').disabled = true;
                renderMessages([]);
            }
            initialSnapshot = false;
        }, (error) => {
            setNotice(`Unable to load the inbox: ${error.message}`);
        });
    }

    function subscribeToPresence() {
        if (presenceUnsubscribe) presenceUnsubscribe();
        presenceUnsubscribe = onSnapshot(doc(db, 'chatMeta', 'presence'), (snapshot) => {
            if (isAdmin) return;
            const lastSeen = snapshot.exists() ? messageDate(snapshot.data().lastSeen) : null;
            const online = Boolean(lastSeen && Date.now() - lastSeen.getTime() < 75000);
            setStatus(online ? 'Online now' : 'Away - leave a message anytime', online);
        }, (error) => {
            setStatus('Availability unavailable', false);
            setNotice(`Unable to check availability: ${error.message}`);
        });
    }

    async function updatePresence() {
        if (!isAdmin || !currentUser) return;
        try {
            await setDoc(doc(db, 'chatMeta', 'presence'), { lastSeen: serverTimestamp() }, { merge: true });
            setStatus('Online now', true);
        } catch (error) {
            setStatus('Presence unavailable', false);
            setNotice(`Unable to update admin status: ${error.message}`);
        }
    }

    function startPresenceHeartbeat() {
        if (presenceTimer) clearInterval(presenceTimer);
        updatePresence();
        presenceTimer = setInterval(updatePresence, 20000);
    }

    async function getInitialUser() {
        if (auth.currentUser) return auth.currentUser;
        return new Promise((resolve, reject) => {
            let unsubscribe = () => {};
            unsubscribe = onAuthStateChanged(auth, (user) => {
                unsubscribe();
                resolve(user);
            }, reject);
        });
    }

    async function restoreVisitorConversation() {
        const savedId = localStorage.getItem(conversationStorageKey);
        if (!savedId) return;
        let conversationSnapshot;
        try {
            conversationSnapshot = await getDoc(doc(db, 'conversations', savedId));
        } catch (error) {
            if (error.code !== 'permission-denied' && error.code !== 'firestore/permission-denied') {
                throw error;
            }
            localStorage.removeItem(conversationStorageKey);
            setNotice('Your previous conversation could not be restored. You can start a new message.');
            return;
        }
        if (!conversationSnapshot.exists()) {
            localStorage.removeItem(conversationStorageKey);
            return;
        }
        const conversation = { id: conversationSnapshot.id, ...conversationSnapshot.data() };
        if (conversation.visitorUid !== currentUser.uid) {
            localStorage.removeItem(conversationStorageKey);
            return;
        }
        currentConversation = conversation;
        $('chatVisitorName').value = conversation.visitorName || '';
        $('chatVisitorIntro').hidden = true;
        $('chatThreadTitle').textContent = 'Chat with Remy';
        $('chatThreadSubtitle').textContent = 'Your private conversation';
        unreadByConversation.set(conversation.id, 0);
        setUnreadCount();
        $('chatSend').disabled = false;
        subscribeToMessages(conversation.id);
    }

    async function connectChat() {
        if (connectionPromise) return connectionPromise;
        connectionPromise = (async () => {
            if (!config || !config.apiKey || !config.projectId) {
                throw new Error('Firebase web configuration is missing.');
            }
            let user = auth.currentUser;
            if (!user) user = await getInitialUser();
            if (!user) {
                const credential = await signInAnonymously(auth);
                user = credential.user;
            }
            currentUser = user;
            if (user.uid === adminUid) {
                await becomeAdmin(user);
                return;
            }
            if (!user.isAnonymous) {
                throw new Error('This account is not authorized as the admin.');
            }
            isAdmin = false;
            subscribeToPresence();
            await restoreVisitorConversation();
            $('chatSend').disabled = false;
        })().catch((error) => {
            connectionPromise = null;
            setStatus('Connection unavailable', false);
            setNotice(`Chat connection failed: ${error.message}`);
            throw error;
        });
        return connectionPromise;
    }

    async function becomeAdmin(user) {
        if (user.uid !== adminUid) {
            throw new Error('This account is not authorized as the admin.');
        }
        if (presenceUnsubscribe) {
            presenceUnsubscribe();
            presenceUnsubscribe = null;
        }
        if (messagesUnsubscribe) {
            messagesUnsubscribe();
            messagesUnsubscribe = null;
        }
        currentUser = user;
        currentConversation = null;
        localStorage.removeItem(conversationStorageKey);
        isAdmin = true;
        chatWindow.classList.add('admin-mode');
        $('chatAdminButton').textContent = 'Sign out';
        $('chatTitle').textContent = 'Admin inbox';
        $('chatThreadTitle').textContent = 'Select a conversation';
        $('chatThreadSubtitle').textContent = 'Inactive conversations are cleared when you sign in.';
        $('chatVisitorIntro').hidden = true;
        $('chatLogin').classList.remove('is-open');
        $('chatLogin').setAttribute('aria-hidden', 'true');
        $('chatAdminEmail').value = '';
        $('chatAuthMessage').textContent = '';
        $('chatSend').disabled = true;
        setNotice('');
        setStatus('Online now', true);
        startPresenceHeartbeat();
        subscribeToInbox();
        clearInactiveConversations().catch((error) => {
            setNotice(`Unable to clear inactive conversations: ${error.message}`);
        });
        renderMessages([]);
    }

    async function openConversation(conversation) {
        currentConversation = conversation;
        unreadByConversation.set(conversation.id, 0);
        setUnreadCount();
        renderInbox();
        $('chatThreadTitle').textContent = conversation.visitorName || 'Visitor';
        const lastActivity = messageDate(conversation.lastActivity);
        $('chatThreadSubtitle').textContent = lastActivity
            ? `Last active ${new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(lastActivity)}`
            : 'Conversation';
        $('chatSend').disabled = false;
        subscribeToMessages(conversation.id);
    }

    async function sendMessage(body) {
        if (!currentUser) throw new Error('Chat session is not ready.');
        if (!currentConversation && !isAdmin) {
            const visitorName = $('chatVisitorName').value.trim().slice(0, 60) || 'Visitor';
            const conversationRef = await addDoc(collection(db, 'conversations'), {
                visitorUid: currentUser.uid,
                visitorName,
                createdAt: serverTimestamp(),
                lastActivity: serverTimestamp(),
                lastMessage: '',
                lastSenderUid: '',
                lastMessageId: ''
            });
            currentConversation = {
                id: conversationRef.id,
                visitorUid: currentUser.uid,
                visitorName
            };
            localStorage.setItem(conversationStorageKey, conversationRef.id);
            localStorage.setItem(visitorNameStorageKey, visitorName);
            $('chatVisitorIntro').hidden = true;
            $('chatThreadTitle').textContent = 'Chat with Remy';
            $('chatThreadSubtitle').textContent = 'Your private conversation';
            unreadByConversation.set(conversationRef.id, 0);
            subscribeToMessages(conversationRef.id);
        }
        if (!currentConversation) throw new Error('Select a conversation before replying.');
        const messageRef = doc(collection(db, 'conversations', currentConversation.id, 'messages'));
        const batch = writeBatch(db);
        batch.set(messageRef, {
            senderUid: currentUser.uid,
            body: body.slice(0, 2000),
            createdAt: serverTimestamp()
        });
        batch.update(doc(db, 'conversations', currentConversation.id), {
            lastActivity: serverTimestamp(),
            lastMessage: body.slice(0, 2000),
            lastSenderUid: currentUser.uid,
            lastMessageId: messageRef.id
        });
        await batch.commit();
    }

    async function clearInactiveConversations() {
        const cutoff = Timestamp.fromMillis(Date.now() - 30 * 24 * 60 * 60 * 1000);
        let deletedCount = 0;

        while (true) {
            const expired = await getDocs(query(
                collection(db, 'conversations'),
                where('lastActivity', '<', cutoff),
                orderBy('lastActivity'),
                limit(20)
            ));
            if (expired.empty) break;

            for (const conversation of expired.docs) {
                const messages = collection(db, 'conversations', conversation.id, 'messages');
                while (true) {
                    const oldMessages = await getDocs(query(messages, limit(400)));
                    if (oldMessages.empty) break;
                    const batch = writeBatch(db);
                    oldMessages.docs.forEach((message) => batch.delete(message.ref));
                    await batch.commit();
                }

                const batch = writeBatch(db);
                batch.delete(conversation.ref);
                await batch.commit();
                deletedCount += 1;
            }
        }

        if (deletedCount) {
            setNotice(`Cleared ${deletedCount} conversation${deletedCount === 1 ? '' : 's'} inactive for over 30 days.`);
        }
    }

    async function signOutAdmin() {
        if (presenceTimer) {
            clearInterval(presenceTimer);
            presenceTimer = null;
        }
        let presenceError = '';
        try {
            await setDoc(doc(db, 'chatMeta', 'presence'), { lastSeen: Timestamp.fromMillis(0) }, { merge: true });
        } catch (error) {
            presenceError = error.message;
        }
        if (inboxUnsubscribe) {
            inboxUnsubscribe();
            inboxUnsubscribe = null;
        }
        if (messagesUnsubscribe) {
            messagesUnsubscribe();
            messagesUnsubscribe = null;
        }
        if (presenceUnsubscribe) {
            presenceUnsubscribe();
            presenceUnsubscribe = null;
        }
        try {
            await signOut(auth);
            isAdmin = false;
            currentConversation = null;
            currentUser = null;
            connectionPromise = null;
            inboxConversations = [];
            lastInboxMessage.clear();
            unreadByConversation.clear();
            localStorage.removeItem(conversationStorageKey);
            chatWindow.classList.remove('admin-mode');
            $('chatAdminButton').textContent = 'Admin';
            $('chatTitle').textContent = 'Chat with Remy';
            $('chatThreadTitle').textContent = 'Start a conversation';
            $('chatThreadSubtitle').textContent = 'Leave a message anytime; I will reply when I am back.';
            $('chatVisitorIntro').hidden = false;
            $('chatConversationList').replaceChildren();
            renderMessages([]);
            setUnreadCount();
            await connectChat();
            setNotice(presenceError
                ? `Signed out, but admin availability may remain online for up to 75 seconds: ${presenceError}`
                : '');
        } catch (error) {
            setNotice(`Sign out failed: ${error.message}${presenceError ? `; presence update also failed: ${presenceError}` : ''}`);
        }
    }

    async function openChat() {
        revealChat();
        if (!config || !config.apiKey) {
            setStatus('Chat temporarily unavailable', false);
            setNotice('The chat service is not configured. Please try again later.');
            return;
        }
        try {
            await connectChat();
            if (currentConversation) {
                unreadByConversation.set(currentConversation.id, 0);
                setUnreadCount();
            }
        } catch (error) {
            setNotice(`Chat connection failed: ${error.message}`);
        }
    }

    function revealChat() {
        overlay.classList.add('is-open');
        overlay.setAttribute('aria-hidden', 'false');
        document.body.classList.add('menu-open');
        $('chatClose').focus();
    }

    function closeChat() {
        overlay.classList.remove('is-open');
        overlay.setAttribute('aria-hidden', 'true');
        $('chatLogin').classList.remove('is-open');
        $('chatLogin').setAttribute('aria-hidden', 'true');
        $('chatAdminEmail').value = '';
        document.body.classList.remove('menu-open');
    }

    function showLogin() {
        $('chatLogin').classList.add('is-open');
        $('chatLogin').setAttribute('aria-hidden', 'false');
        $('chatAdminEmail').value = '';
        const completingLink = isSignInWithEmailLink(auth, window.location.href);
        $('chatRequestLink').textContent = completingLink ? 'Complete sign in' : 'Email me a sign-in link';
        $('chatAuthMessage').textContent = completingLink
            ? 'Enter the email address that received this sign-in link.'
            : '';
        $('chatLoginClose').focus();
    }

    async function requestAdminLink() {
        const emailInput = $('chatAdminEmail');
        if (!emailInput.reportValidity()) {
            return;
        }
        const email = emailInput.value.trim();
        $('chatRequestLink').disabled = true;
        try {
            if (isSignInWithEmailLink(auth, window.location.href)) {
                $('chatAuthMessage').textContent = 'Completing secure sign in...';
                await completeAdminEmailLink(email);
                return;
            }

            $('chatAuthMessage').textContent = 'Sending a sign-in link...';
            await sendSignInLinkToEmail(auth, email, {
                url: `${window.location.origin}${window.location.pathname}`,
                handleCodeInApp: true
            });
            localStorage.setItem(adminEmailStorageKey, email);
            emailInput.value = '';
            $('chatAuthMessage').textContent = 'Check your inbox and open the link. On another device, enter the same email to finish signing in.';
        } catch (error) {
            $('chatAuthMessage').textContent = `Admin sign-in failed: ${error.message}`;
        } finally {
            $('chatRequestLink').disabled = false;
        }
    }

    async function completeAdminEmailLink(email) {
        try {
            const credential = await signInWithEmailLink(auth, email, window.location.href);
            if (credential.user.uid !== adminUid) {
                await signOut(auth);
                throw new Error('This account is not authorized as the admin.');
            }
            localStorage.removeItem(adminEmailStorageKey);
            window.history.replaceState(null, document.title, window.location.pathname);
            await becomeAdmin(credential.user);
            revealChat();
        } catch (error) {
            localStorage.removeItem(adminEmailStorageKey);
            window.history.replaceState(null, document.title, window.location.pathname);
            $('chatRequestLink').textContent = 'Email me a sign-in link';
            throw error;
        }
    }

    async function submitMessage(event) {
        event.preventDefault();
        const body = messageInput.value.trim();
        if (!body) return;
        $('chatSend').disabled = true;
        try {
            await sendMessage(body);
            messageInput.value = '';
            setNotice('');
            messageInput.focus();
        } catch (error) {
            setNotice(`Message could not be sent: ${error.message}`);
        } finally {
            $('chatSend').disabled = isAdmin && !currentConversation;
        }
    }

    function startApp() {
        try {
            app = initializeApp(config);
            auth = getAuth(app);
            db = getFirestore(app);
        } catch (error) {
            setStatus('Chat temporarily unavailable', false);
            setNotice(`Firebase could not initialize: ${error.message}`);
            return;
        }

        $('chatLauncher').addEventListener('click', openChat);
        document.querySelectorAll('.open-chat').forEach((button) => {
            button.addEventListener('click', () => {
                if (typeof window.closeMobileMenu === 'function') window.closeMobileMenu();
                openChat();
            });
        });
        $('chatClose').addEventListener('click', closeChat);
        overlay.addEventListener('click', (event) => {
            if (event.target === overlay) closeChat();
        });
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && overlay.classList.contains('is-open')) closeChat();
        });
        $('chatAdminButton').addEventListener('click', () => {
            if (isAdmin) signOutAdmin();
            else showLogin();
        });
        $('chatLoginClose').addEventListener('click', () => {
            $('chatLogin').classList.remove('is-open');
            $('chatLogin').setAttribute('aria-hidden', 'true');
            $('chatAdminEmail').value = '';
        });
        $('chatRequestLink').addEventListener('click', requestAdminLink);
        $('chatComposer').addEventListener('submit', submitMessage);
        messageInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                $('chatComposer').requestSubmit();
            }
        });
        $('chatInboxSearch').addEventListener('input', renderInbox);
        $('chatInboxFilter').addEventListener('change', (event) => {
            inboxFilter = event.currentTarget.value;
            renderInbox();
        });
        document.querySelectorAll('[data-chat-prompt]').forEach((button) => {
            button.addEventListener('click', () => {
                messageInput.value = button.dataset.chatPrompt;
                messageInput.focus();
            });
        });
        $('chatBackToInbox').addEventListener('click', () => {
            currentConversation = null;
            if (messagesUnsubscribe) {
                messagesUnsubscribe();
                messagesUnsubscribe = null;
            }
            $('chatThreadTitle').textContent = 'Select a conversation';
            $('chatThreadSubtitle').textContent = 'Choose a visitor from your inbox.';
            $('chatSend').disabled = true;
            renderMessages([]);
            renderInbox();
        });
        $('chatNotifications').addEventListener('click', async () => {
            if (!('Notification' in window)) {
                window.showNotification('This browser does not support desktop notifications.', 'error');
                return;
            }
            try {
                const permission = await Notification.requestPermission();
                $('chatNotifications').innerHTML = permission === 'granted'
                    ? '<i class="fas fa-bell" aria-hidden="true"></i>'
                    : '<i class="far fa-bell-slash" aria-hidden="true"></i>';
                window.showNotification(
                    permission === 'granted' ? 'Desktop notifications enabled.' : 'Notification permission was not granted.',
                    permission === 'granted' ? 'success' : 'error'
                );
            } catch (error) {
                window.showNotification(`Could not request notifications: ${error.message}`, 'error');
            }
        });

        $('chatVisitorName').value = localStorage.getItem(visitorNameStorageKey) || '';
        $('chatVisitorName').addEventListener('change', () => {
            localStorage.setItem(visitorNameStorageKey, $('chatVisitorName').value.trim().slice(0, 60));
        });
        setStatus('Away - leave a message anytime', false);
        if (isSignInWithEmailLink(auth, window.location.href)) {
            const savedEmail = localStorage.getItem(adminEmailStorageKey);
            if (savedEmail) {
                completeAdminEmailLink(savedEmail).catch((error) => {
                    revealChat();
                    showLogin();
                    $('chatAuthMessage').textContent = `Admin sign-in failed: ${error.message}`;
                    connectChat().catch((connectionError) => {
                        setNotice(`Chat connection failed: ${connectionError.message}`);
                    });
                });
            } else {
                revealChat();
                showLogin();
                connectChat().catch((error) => {
                    setNotice(`Chat connection failed: ${error.message}`);
                });
            }
        } else {
            connectChat().catch((error) => {
                setNotice(`Chat connection failed: ${error.message}`);
            });
        }
    }

    startApp();
})();
