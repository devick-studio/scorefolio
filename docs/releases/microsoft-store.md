# Microsoft Store 패키지

Store판은 MSIX(`.appx`) 패키지다. GitHub판(NSIS 설치 파일, 앱 안 업데이트)과 한 코드로 만들고, 실행 중 `process.windowsStore`로 판을 구분한다. 결정 근거는 [Store 배포 결정](../decisions/microsoft-store-distribution.md)에 있다.

## 패키지 만들기

```powershell
npm run dist:store
```

산출물은 `dist\ScoreFolio-Store-<버전>.appx`이다(예: `ScoreFolio-Store-0.2.0.appx`). 서명은 하지 않는다. 이 파일을 그대로 Store에 제출하면 Store가 다시 서명한다. GitHub판 설치 파일은 `npm run dist -- --publish never`로 따로 만든다.

## 로컬 테스트

서명하지 않은 패키지는 설치되지 않는다. 테스트 인증서로 서명해 설치하고, 끝나면 인증서를 반드시 정리한다. 인증서 Subject는 `package.json`의 `build.appx.publisher`(`CN=35A7BEA3-4631-43CE-B850-F3A5578625A4`)와 정확히 같아야 한다.

1. 자체 서명 인증서를 만든다.

   ```powershell
   New-SelfSignedCertificate -Type Custom -Subject "CN=35A7BEA3-4631-43CE-B850-F3A5578625A4" -KeyUsage DigitalSignature -FriendlyName "ScoreFolio Test" -CertStoreLocation Cert:\CurrentUser\My -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3","2.5.29.19={text}")
   ```

2. 서명용 `.pfx`(개인 키 포함)와 신뢰 저장소에 넣을 `.cer`(공개 인증서)를 내보낸다. 저장소 밖의 임시 폴더에 두고 커밋하지 않는다.

   ```powershell
   $cert = Get-ChildItem Cert:\CurrentUser\My | Where-Object Subject -eq 'CN=35A7BEA3-4631-43CE-B850-F3A5578625A4'
   $pw = Read-Host -AsSecureString '암호'
   Export-PfxCertificate -Cert $cert -FilePath $env:TEMP\scorefolio-test.pfx -Password $pw
   Export-Certificate -Cert $cert -FilePath $env:TEMP\scorefolio-test.cer
   ```

3. 관리자 PowerShell(새 창)에서 `.cer`만 신뢰할 수 있는 게시자 저장소로 가져온다. 공개 인증서만 넣으므로 개인 키가 LocalMachine에 남지 않는다. `.pfx`는 서명에만 쓴다.

   ```powershell
   Import-Certificate -FilePath $env:TEMP\scorefolio-test.cer -CertStoreLocation Cert:\LocalMachine\TrustedPeople
   ```

4. 패키지에 서명한다(`signtool`은 Windows SDK에 들어 있다). `/p`에는 `$pw`(SecureString)를 쓸 수 없고 평문 암호를 직접 적어야 하므로, 테스트용 일회성 암호를 쓰고 셸 기록에 남기지 않는다.

   ```powershell
   signtool sign /fd SHA256 /f <pfx> /p <암호> dist\ScoreFolio-Store-<버전>.appx
   ```

5. 설치한다.

   ```powershell
   Add-AppxPackage dist\ScoreFolio-Store-<버전>.appx
   ```

6. 제거한다.

   ```powershell
   Get-AppxPackage -Name DevickStudio.ScoreFolio | Remove-AppxPackage
   ```

7. 인증서를 정리한다. Subject가 정확히 `CN=35A7BEA3-4631-43CE-B850-F3A5578625A4`인 항목만 지운다. 먼저 대상 목록을 확인한다. 가져온 저장소는 `Cert:\LocalMachine\TrustedPeople` 하나다(공개 인증서만 들어 있다).

   ```powershell
   Get-ChildItem Cert:\LocalMachine\TrustedPeople | Where-Object Subject -eq 'CN=35A7BEA3-4631-43CE-B850-F3A5578625A4'
   Get-ChildItem Cert:\CurrentUser\My | Where-Object Subject -eq 'CN=35A7BEA3-4631-43CE-B850-F3A5578625A4'
   ```

   목록이 의도한 인증서뿐이면 지운다. `Cert:\CurrentUser\My`에는 개인 키가 있으므로 `-DeleteKey`로 키까지 지운다(`Remove-Item`만으로는 개인 키가 남는다). `-DeleteKey`는 파이프로 넘기면 동작하지 않으므로 `-Path`로 경로를 준다. Windows PowerShell 5.1(`powershell.exe`)에서 확인했다. 내보낸 `.pfx`와 `.cer` 파일도 `%TEMP%`에서 지운다.

   ```powershell
   Get-ChildItem Cert:\LocalMachine\TrustedPeople | Where-Object Subject -eq 'CN=35A7BEA3-4631-43CE-B850-F3A5578625A4' | Remove-Item   # 관리자 PowerShell
   Get-ChildItem Cert:\CurrentUser\My | Where-Object Subject -eq 'CN=35A7BEA3-4631-43CE-B850-F3A5578625A4' | ForEach-Object { Remove-Item -Path $_.PSPath -DeleteKey }   # Windows PowerShell 5.1
   Get-ChildItem Cert:\LocalMachine\TrustedPeople | Where-Object Subject -eq 'CN=35A7BEA3-4631-43CE-B850-F3A5578625A4'   # 결과가 비어야 한다
   Remove-Item $env:TEMP\scorefolio-test.pfx, $env:TEMP\scorefolio-test.cer
   ```

테스트 전에는 실제 `%APPDATA%\ScoreFolio`와 `%USERPROFILE%\ScoreFolio`를 다른 이름으로 옮겨 두고, 끝나면 되돌린다. 개발용 `npm start`도 같은 `%USERPROFILE%\ScoreFolio`를 쓰기 때문이다.

## 패키지 ID

`package.json`의 `build.appx`에는 Partner Center 제품 ID 화면의 값이 들어 있다(2026-12-05 반영).

| 항목 | 값 | Partner Center |
| --- | --- | --- |
| `identityName` | `DevickStudio.ScoreFolio` | 패키지/ID/이름 |
| `publisher` | `CN=35A7BEA3-4631-43CE-B850-F3A5578625A4` | 패키지/ID/게시자 |
| `publisherDisplayName` | `Devick Studio` | 게시자 표시 이름 |

값을 바꾸면 패키지 패밀리 이름이 달라져 이전에 설치한 패키지와 다른 앱이 된다. 이전 설치본은 제거하고 새로 설치한다. 라이브러리는 `%USERPROFILE%\ScoreFolio`에 있어 그대로 남는다.

## 제출 전에 다시 볼 항목

- `MaxVersionTested`: 지금 매니페스트에는 `minVersion`과 같은 `10.0.18362.0`이 들어 있다. 제출 전에 의도한 값인지 확인한다. 매니페스트는 `C:\Windows\System32\tar.exe -xf dist\ScoreFolio-Store-<버전>.appx AppxManifest.xml`로 풀어 본다(Git Bash의 `tar`와 `Expand-Archive`는 `.appx`를 풀지 못한다).
- 타일 이미지(`build/appx/`의 PNG 4종): 투명한 부분 뒤에 `backgroundColor`(`#15181C`)가 깔린다. 시작 메뉴와 Store 목록에서 보이는 모습을 눈으로 확인한다.
- 제한 기능은 `runFullTrust` 하나다. 다른 제한 기능이 늘지 않았는지 본다.

## Partner Center 제출 순서

Partner Center 계정 등록과 신원 확인, 이름 예약, 제출은 사용자가 직접 한다.

1. 앱 이름을 예약한다.
2. 위 표의 값을 `package.json`에 반영한다.
3. `npm run dist:store`로 서명 없이 빌드한다.
4. Store 목록에는 [목록 문구](store-listing/listing-ko.md)와 `store-listing/screenshots/`의 스크린샷을 쓴다.
5. 패키지를 올려 제출한다. 개인정보 처리방침 URL은 저장소가 공개된 뒤의 [`docs/privacy.md`](../privacy.md) 주소를 쓴다.

CI에서 MSIX를 만드는 일은 Partner Center 값이 정해진 뒤 따로 정한다.
