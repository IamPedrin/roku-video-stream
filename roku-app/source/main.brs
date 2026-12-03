sub Main()
    print "[Main] Iniciando Roku Local Video Stream..."

    screen = CreateObject("roSGScreen")
    m.port = CreateObject("roMessagePort")
    screen.setMessagePort(m.port)

    scene = screen.CreateScene("MainScene")
    screen.show()

    while true
        msg = wait(0, m.port)
        msgType = type(msg)

        if msgType = "roSGScreenEvent"
            if msg.isScreenClosed()
                print "[Main] Tela fechada pelo usuario. Encerrando canal."
                return
            end if
        end if
    end while
end sub
