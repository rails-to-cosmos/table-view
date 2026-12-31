module Main (main) where

import Control.Concurrent (forkIO, threadDelay)
import Control.Monad (unless, void)
import Data.IORef (modifyIORef', newIORef, readIORef)
import System.Environment (getArgs)
import System.Posix.Signals (raiseSignal, sigINT)
import TableView.Window (nativeWindow)

main :: IO ()
main = do
    [url] <- getArgs
    calls <- newIORef (0 :: Int)
    failures <- newIORef (0 :: Int)
    let poll counter = modifyIORef' counter (+ 1) >> pure Nothing
        open page feed = nativeWindow (50, 300) "Lifecycle" page feed print (const (pure ()))
        timed counter = Just (25, poll counter)
    open url (timed calls)
    before <- readIORef calls
    open url Nothing
    after <- readIORef calls
    void (forkIO (threadDelay 2000000 >> raiseSignal sigINT))
    open (url ++ ".missing") (timed failures)
    failed <- readIORef failures
    putStrLn
        ("Polls during load, after close, after failed load " ++ show (before, after - before, failed))
    unless (before > 0 && after == before && failed == 0) (fail "Unexpected poll counts")
