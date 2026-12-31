{-# LANGUAGE CPP #-}
{-# LANGUAGE ScopedTypeVariables #-}

module TableView.Window (
    nativeAvailable,
    nativeWindow,
    fileFeed,
    pollInterval,
    zoomAsked,
) where

import Data.Text (Text)
import Data.Word (Word32)
import Text.Read (readMaybe)

#ifdef NATIVE_WINDOW

import Control.Applicative ((<|>))
import Control.Exception (SomeException, bracket, finally, throwIO, try)
import Control.Monad (unless, void, when)
import Data.GI.Base (castTo)
import Data.IORef (IORef, newIORef, readIORef, writeIORef)
import Data.Time.Clock.POSIX (POSIXTime)
import System.IO (BufferMode (LineBuffering), hPutStrLn, hSetBuffering, stderr, stdout)
import System.Posix.Files (FileStatus, getFileStatus, modificationTimeHiRes)
import System.Posix.Signals (Handler (Catch), installHandler, sigINT)

import qualified Data.Text as T
import qualified Data.Text.Encoding as TE
import qualified Data.Text.IO as TIO
import qualified GI.GLib as GLib
import qualified GI.Gdk as Gdk
import qualified GI.Gio as Gio
import qualified GI.Gtk as Gtk
import qualified GI.JavaScriptCore as JSC
import qualified GI.WebKit2 as WK

#endif

nativeAvailable :: Bool
nativeWindow ::
    (Int, Int) ->
    String ->
    String ->
    -- | streaming feed: (poll ms, next payload)
    Maybe (Int, IO (Maybe Text)) ->
    -- | the page's quit reason (closes the window)
    (Text -> IO ()) ->
    -- | a page action (window stays open)
    (Text -> IO ()) ->
    IO ()
fileFeed :: FilePath -> IO (IO (Maybe Text))
pollInterval :: Integer -> Maybe Int
pollInterval ms
    | ms >= 1 && ms <= min (toInteger (maxBound :: Int)) (toInteger (maxBound :: Word32)) =
        Just (fromInteger ms)
    | otherwise = Nothing

validateFeed :: Maybe (Int, IO (Maybe Text)) -> IO ()
validateFeed (Just (ms, _))
    | Nothing <- pollInterval (toInteger ms) = ioError (userError "Feed poll interval out of range")
validateFeed _ = pure ()

zoomAsked :: (Int, Int) -> String -> Maybe Double
zoomAsked (low, high) said = do
    level <- readMaybe said
    if isNaN level || isInfinite level
        then Nothing
        else Just (max (asLevel low) (min (asLevel high) level))
  where
    asLevel percent = fromIntegral percent / 100

#ifdef NATIVE_WINDOW

nativeAvailable = True

nativeWindow band title url feed onQuit onAction = do
    validateFeed feed
    hSetBuffering stdout LineBuffering
    (started, _args) <- Gtk.initCheck Nothing
    unless started (throwIO (userError "GTK could not open a display"))
    paintBlack
    win <- Gtk.windowNew Gtk.WindowTypeToplevel
    Gtk.windowSetTitle win (T.pack title)
    Gtk.windowSetDefaultSize win 1200 800
    view <- WK.webViewNew
    rgba <- black
    WK.webViewSetBackgroundColor view rgba
    Gtk.containerAdd win view
    running <- newIORef True
    _ <- Gtk.onWidgetDestroy win (writeIORef running False >> Gtk.mainQuit)
    _ <- WK.onWebViewDecidePolicy view (elsewhere win)
    ucm <- WK.webViewGetUserContentManager view
    connectMessage ucm handlerName (openMessage win)
    connectMessage ucm quitName (quitMessage onQuit win)
    connectMessage ucm actionName (actionMessage onAction)
    connectMessage ucm zoomName (zoomMessage band view)
    override <-
        WK.userScriptNew
            openOverride
            WK.UserContentInjectedFramesTopFrame
            WK.UserScriptInjectionTimeStart
            Nothing
            Nothing
    WK.userContentManagerAddScript ucm override
    Gtk.widgetShowAll win
    bracket (startFeed view feed) (mapM_ GLib.sourceRemove) $ \_ -> do
        WK.webViewLoadUri view (T.pack url)
        bracket
            (installHandler sigINT (Catch (quitLoop win running)) Nothing)
            (\previous -> void (installHandler sigINT previous Nothing))
            (\_ -> Gtk.main `finally` writeIORef running False)

connectMessage :: WK.UserContentManager -> Text -> (WK.JavascriptResult -> IO ()) -> IO ()
connectMessage manager name callback = do
    _ <- WK.onUserContentManagerScriptMessageReceived manager (Just name) callback
    void (WK.userContentManagerRegisterScriptMessageHandler manager name)

data FeedLoad = Loading | LoadFailed | Ready Text Bool

startFeed :: WK.WebView -> Maybe (Int, IO (Maybe Text)) -> IO (Maybe Word32)
startFeed _ Nothing = pure Nothing
startFeed view (Just (ms, next)) = do
    load <- newIORef Loading
    latest <- newIORef Nothing
    let onLoad WK.LoadEventStarted = writeIORef load Loading
        -- WebKit emits Finished after load failures as well.
        onLoad WK.LoadEventFinished = do
            state <- readIORef load
            case state of
                Loading -> WK.webViewGetUri view >>= mapM_ (\uri -> writeIORef load (Ready uri True))
                _ -> pure ()
        onLoad _ = pure ()
    _ <- WK.onWebViewLoadFailed view $ \_ uri failure -> do
        writeIORef load LoadFailed
        hPutStrLn stderr ("  window: could not load " <> T.unpack uri <> ": " <> show failure)
        -- The stock error page would start another load without a feed consumer.
        pure True
    _ <- WK.onWebViewLoadChanged view onLoad
    Just <$> GLib.timeoutAdd GLib.PRIORITY_DEFAULT (fromIntegral ms) (tick view load latest next)

tick :: WK.WebView -> IORef FeedLoad -> IORef (Maybe (Text, Text)) -> IO (Maybe Text) -> IO Bool
tick view load latest next = do
    state <- readIORef load
    case state of
        Ready uri replay -> do
            fresh <- next
            cached <- readIORef latest
            let previous = do
                    (cachedUri, payload) <- cached
                    if replay && cachedUri == uri then Just payload else Nothing
            writeIORef load (Ready uri False)
            mapM_ (\payload -> writeIORef latest (Just (uri, payload)) >> inject payload) (fresh <|> previous)
        _ -> pure ()
    pure True
  where
    inject payload =
        WK.webViewRunJavascript
            view
            (T.concat [T.pack "window.__ingest && window.__ingest(", payload, T.pack ")"])
            (Nothing :: Maybe Gio.Cancellable)
            Nothing

readIfChanged :: IORef (Maybe POSIXTime) -> FilePath -> IO (Maybe Text)
readIfChanged seen path = do
    estat <- try (getFileStatus path)
    case estat of
        Left (_ :: SomeException) -> pure Nothing
        Right (s :: FileStatus) -> do
            let m = modificationTimeHiRes s
            prev <- readIORef seen
            if prev == Just m
                then pure Nothing
                else do
                    etxt <- try (TIO.readFile path)
                    case etxt of
                        Left (_ :: SomeException) -> pure Nothing
                        Right payload -> writeIORef seen (Just m) >> pure (Just payload)

fileFeed path = do
    seen <- newIORef Nothing
    pure (readIfChanged seen path)

elsewhere :: Gtk.Window -> WK.PolicyDecision -> WK.PolicyDecisionType -> IO Bool
elsewhere win decision kind
    | kind /= WK.PolicyDecisionTypeNewWindowAction = pure False
    | otherwise = do
        uri <- navigationUri decision
        WK.policyDecisionIgnore decision
        case uri of
            Just u | webby u -> popupOpen win u
            Just u -> systemOpen win u
            Nothing -> pure ()
        pure True

handlerName :: Text
handlerName = T.pack "popup"

quitName :: Text
quitName = T.pack "quit"

actionName :: Text
actionName = T.pack "action"

zoomName :: Text
zoomName = T.pack "zoom"

quitMessage :: (Text -> IO ()) -> Gtk.Window -> WK.JavascriptResult -> IO ()
quitMessage onQuit win result = do
    said <- WK.javascriptResultGetJsValue result >>= JSC.valueToString
    onQuit said
    Gtk.widgetDestroy win

actionMessage :: (Text -> IO ()) -> WK.JavascriptResult -> IO ()
actionMessage onAction result =
    WK.javascriptResultGetJsValue result >>= JSC.valueToString >>= onAction

zoomMessage :: (Int, Int) -> WK.WebView -> WK.JavascriptResult -> IO ()
zoomMessage band view result = do
    value <- WK.javascriptResultGetJsValue result
    said <- JSC.valueToString value
    maybe (pure ()) (WK.webViewSetZoomLevel view) (zoomAsked band (T.unpack said))

openOverride :: Text
openOverride =
    T.concat
        [ T.pack "window.open = function (u) {"
        , T.pack " window.webkit.messageHandlers."
        , handlerName
        , T.pack ".postMessage(String(u));"
        , T.pack " return null; };"
        ]

openMessage :: Gtk.Window -> WK.JavascriptResult -> IO ()
openMessage win result = do
    value <- WK.javascriptResultGetJsValue result
    uri <- JSC.valueToString value
    if webby uri then popupOpen win uri else systemOpen win uri

webby :: Text -> Bool
webby u = any ((`T.isPrefixOf` u) . T.pack) ["http://", "https://"]

popupOpen :: Gtk.Window -> Text -> IO ()
popupOpen win uri = do
    view <- popupShell win uri
    WK.webViewLoadUri view uri

popupShell :: Gtk.Window -> Text -> IO WK.WebView
popupShell win uri = do
    (w, h) <- Gtk.windowGetSize win
    pop <- Gtk.windowNew Gtk.WindowTypeToplevel
    Gtk.windowSetTitle pop uri
    Gtk.windowSetTransientFor pop (Just win)
    Gtk.windowSetPosition pop Gtk.WindowPositionCenterOnParent
    Gtk.windowSetDefaultSize pop (max 400 (w * 4 `div` 5)) (max 300 (h * 9 `div` 10))
    view <- WK.webViewNew
    rgba <- black
    WK.webViewSetBackgroundColor view rgba
    Gtk.containerAdd pop view
    _ <- WK.onWebViewDecidePolicy view (inPlace view)
    _ <- Gtk.onWidgetKeyPressEvent pop $ \ev -> do
        kv <- Gdk.getEventKeyKeyval ev
        if kv == Gdk.KEY_Escape
            then True <$ Gtk.widgetDestroy pop
            else pure False
    Gtk.widgetShowAll pop
    pure view

inPlace :: WK.WebView -> WK.PolicyDecision -> WK.PolicyDecisionType -> IO Bool
inPlace view decision kind
    | kind /= WK.PolicyDecisionTypeNewWindowAction = pure False
    | otherwise = do
        uri <- navigationUri decision
        WK.policyDecisionIgnore decision
        maybe (pure ()) (WK.webViewLoadUri view) uri
        pure True

navigationUri :: WK.PolicyDecision -> IO (Maybe Text)
navigationUri decision = do
    navigation <- castTo WK.NavigationPolicyDecision decision
    case navigation of
        Nothing -> pure Nothing
        Just nav -> do
            action <- WK.navigationPolicyDecisionGetNavigationAction nav
            request <- WK.navigationActionGetRequest action
            Just <$> WK.uRIRequestGetUri request

systemOpen :: Gtk.Window -> Text -> IO ()
systemOpen win uri = do
    outcome <- try (Gtk.showUriOnWindow (Just win) uri (fromIntegral Gdk.CURRENT_TIME))
    case outcome of
        Right () -> pure ()
        Left err ->
            putStrLn
                ( "  window:  could not open "
                    <> T.unpack uri
                    <> ": "
                    <> show (err :: SomeException)
                )

quitLoop :: Gtk.Window -> IORef Bool -> IO ()
quitLoop win running = void $ GLib.idleAdd GLib.PRIORITY_DEFAULT $ do
    active <- readIORef running
    when active (Gtk.widgetDestroy win)
    pure False

paintBlack :: IO ()
paintBlack = do
    screen <- Gdk.screenGetDefault
    case screen of
        Nothing -> pure () -- No display, and 'Gtk.init' has already said so.
        Just s -> do
            css <- Gtk.cssProviderNew
            Gtk.cssProviderLoadFromData css (TE.encodeUtf8 (T.pack "window{background:#000000}"))
            Gtk.styleContextAddProviderForScreen s css appPriority
  where
    appPriority :: Word32
    appPriority = fromIntegral Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION

black :: IO Gdk.RGBA
black = do
    rgba <- Gdk.newZeroRGBA
    Gdk.setRGBARed rgba 0
    Gdk.setRGBAGreen rgba 0
    Gdk.setRGBABlue rgba 0
    Gdk.setRGBAAlpha rgba 1
    pure rgba

#else

nativeAvailable = False

nativeWindow _band _title url feed _onQuit _onAction = do
    validateFeed feed
    putStrLn
        ( "  window:  no native window in this build (cabal -f native-window); open "
            <> url
            <> " yourself"
        )

fileFeed _ = pure (pure Nothing)

#endif
