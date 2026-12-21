import {
  selectProfile,
  type ProfileList,
  describeProfile,
  createScenario,
  LoadProfile,
  createI4PeakTestSignInScenario,
  createI3SpikeSignInScenario,
  createStressTestSignInScenario,
  createI4PeakTestSignUpScenario
} from '../common/utils/config/load-profiles'
import http, { type Response } from 'k6/http'

import { type Options } from 'k6/options'
import { timeGroup } from '../common/utils/request/timing'
import {
  isStatusCode200,
  isStatusCode202,
  isStatusCode302,
  redirectLocationValidation,
  pageContentCheck
} from '../common/utils/checks/assertions'
import { iterationsStarted, iterationsCompleted } from '../common/utils/custom_metric/counter'
import { getEnv } from '../common/utils/config/environment-variables'
import { getThresholds } from '../common/utils/config/thresholds'
import { generateIdentityPayload } from './sis/utils/requestGenerator'
import { signJwt } from '../common/utils/authentication/jwt'
import { fail } from 'k6'
import { uuidv4 } from '../common/utils/jslib'
import { sleepBetween } from '../common/utils/sleep/sleepBetween'

const profiles: ProfileList = {
  smoke: {
    ...createScenario('sisIDproving', LoadProfile.smoke),
    ...createScenario('sisIDreuse', LoadProfile.smoke),
    ...createScenario('useridentity', LoadProfile.smoke)
  },
  perf006Iteration7PeakTest: {
    ...createI4PeakTestSignInScenario('useridentity', 71, 15, 33)
  },
  perf006Iteration7SpikeTest: {
    ...createI3SpikeSignInScenario('useridentity', 143, 15, 66)
  },
  perf006Iteration8PeakTest: {
    ...createI4PeakTestSignInScenario('useridentity', 126, 15, 58)
  },
  perf006Iteration8SpikeTest: {
    ...createI3SpikeSignInScenario('useridentity', 227, 15, 104)
  },
  perf006Iteration9StressTest: {
    ...createStressTestSignInScenario('useridentity', 250, 15, 115)
  },
  perf006Iteration10PeakTest: {
    ...createI4PeakTestSignInScenario('useridentity', 267, 15, 122)
  },
  perf006Iteration11PeakTest: {
    ...createI4PeakTestSignUpScenario('sisIDproving', 220, 6, 221),
    ...createI4PeakTestSignInScenario('sisIDreuse', 407, 9, 186, 35)
  }
}

const loadProfile = selectProfile(profiles)
const groupMap = {
  sisIDproving: [
    'B01_SISIDProve_01_LaunchOrchestratorstub_StubCall',
    'B01_SISIDProve_02_ContinueOnOrchStub',
    'B01_SISIDProve_02_ContinueOnOrchStub::01_StubCall',
    'B01_SISIDProve_02_ContinueOnOrchStub::02_Authorize_SISCall',
    'B01_SISIDProve_02_ContinueOnOrchStub::03_StubCall'
  ],
  sisIDreuse: [
    'B02_SISIDReuse_01_LaunchOrchestratorstub_StubCall',
    'B02_SISIDReuse_02_ContinueOrchStub',
    'B02_SISIDReuse_02_ContinueOrchStub::01_StubCall',
    'B02_SISIDReuse_02_ContinueOrchStub::02_Authorize_SISCall',
    'B02_SISIDReuse_03_ConfirmDetails',
    'B02_SISIDReuse_03_ConfirmDetails::01_Continue_SISCall',
    'B02_SISIDReuse_03_ConfirmDetails::02_StubCall'
  ],
  useridentity: [
    'B03_SIS_01_PersistVCStubCall',
    'B03_SIS_02_GetMockTokenForIdentity',
    'B03_SIS_03_IdentityStubCall',
    'B03_SIS_04_GetMockTokenForUserIdentity',
    'B03_SIS_05_UserIdentityCall'
  ]
} as const

export const options: Options = {
  scenarios: loadProfile.scenarios,
  thresholds: getThresholds(groupMap),
  tags: { name: '' }
}

export function setup(): void {
  describeProfile(loadProfile)
}

const environment = getEnv('ENVIRONMENT').toLocaleUpperCase()
const validEnvironments = ['BUILD', 'DEV']
if (!validEnvironments.includes(environment))
  throw new Error(`Environment '${environment}' not in [${validEnvironments.toString()}]`)

const env = {
  evcsStubApiKey: getEnv(`IDENTITY_SIS_${environment}_EVCSSTUB_APIKEY`),
  evcsStubUrl: getEnv(`IDENTITY_SIS_${environment}_EVCSSTUB_URL`),
  mockTokenUrl: getEnv(`IDENTITY_SIS_${environment}_MOCKTOKEN_URL`),
  userIdentityUrl: getEnv(`IDENTITY_SIS_${environment}_USERIDENTITY_URL`),
  userIdentityApiKey: getEnv(`IDENTITY_SIS_${environment}_USERIDENTITY_APIKEY`),
  userIdentityKid: getEnv(`IDENTITY_SIS_${environment}_USERIDENTITY_KID`),
  orchStubEndPoint: getEnv(`IDENTITY_SIS_${environment}_ORCH_STUB_URL`),
  auth_server_public_base_url: getEnv(`IDENTITY_SIS_${environment}_ENV_URL`),
  auth_server_private_base_url: getEnv(`IDENTITY_SIS_${environment}_ENV_PRIVATE_URL`),
  client_id: getEnv(`IDENTITY_SIS_${environment}_CLIENT_ID`)
}

const keys = {
  useridentity: JSON.parse(getEnv(`IDENTITY_SIS_${environment}_USERIDENTITY_PRIVATEKEY`)) as JsonWebKey
}

function DataFormFields(createidentity: string | number): Record<string, string | number> {
  return {
    auth_server_public_base_url: env.auth_server_public_base_url,
    auth_server_private_base_url: env.auth_server_private_base_url,
    createidentity,
    sub: `urn:uuid:${uuidv4()}`,
    govuk_signin_journey_id: uuidv4(),
    response_type: 'code',
    redirect_uri: env.orchStubEndPoint,
    client_id: env.client_id,
    iss: env.client_id,
    aud: env.auth_server_public_base_url,
    state: 'sample-state',
    vtr: 'P3',
    iat: Math.floor(Date.now() / 1000),
    nbf: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 360
  }
}

export function sisIDproving(): void {
  const groups = groupMap.sisIDproving
  let res: Response

  iterationsStarted.add(1)

  // B01_SISIDProve_01_LaunchOrchestratorStub
  res = timeGroup(groups[0], () => http.get(env.orchStubEndPoint), {
    isStatusCode200,
    ...pageContentCheck('Orchestration stub')
  })

  // B01_SISIDProve_02_ContinueOnOrchStub
  timeGroup(groups[1], () => {
    // 01_OrchStub
    res = timeGroup(
      groups[2].split('::')[1],
      () =>
        res.submitForm({
          fields: DataFormFields('false') as Record<string, string>,
          submitSelector: '[type="submit"]',
          params: { redirects: 0 }
        }),
      {
        isStatusCode302,
        ...redirectLocationValidation(`${env.auth_server_public_base_url}/oauth2/authorize?`)
      }
    )

    // 02_Authorize_SISCall
    res = timeGroup(groups[3].split('::')[1], () => http.get(res.headers.Location, { redirects: 2 }), {
      isStatusCode302,
      ...redirectLocationValidation(
        `${env.orchStubEndPoint}/?error=access_denied&error_description=record_unavailable&state=sample-state`
      )
    })

    // 03_OrchStub
    res = timeGroup(groups[4].split('::')[1], () => http.get(res.headers.Location), {
      isStatusCode200,
      validateFinalUrl: r => r.url.includes('record_unavailable'),
      ...pageContentCheck('access_denied')
    })
  })

  iterationsCompleted.add(1)
}

export function sisIDreuse(): void {
  const groups = groupMap.sisIDreuse
  let res: Response

  iterationsStarted.add(1)

  // B02_SISIDReuse_01_LaunchOrchestratorStub
  res = timeGroup(groups[0], () => http.get(env.orchStubEndPoint), {
    isStatusCode200,
    ...pageContentCheck('Orchestration stub')
  })

  // B02_SISIDReuse_02_ContinueOrchStub
  timeGroup(groups[1], () => {
    // 01_OrchStub
    res = timeGroup(
      groups[2].split('::')[1],
      () =>
        res.submitForm({
          fields: DataFormFields('true') as Record<string, string>,
          submitSelector: '[type="submit"]',
          params: { redirects: 0 }
        }),
      {
        isStatusCode302,
        ...redirectLocationValidation(`${env.auth_server_public_base_url}/oauth2/authorize?`)
      }
    )
    // 02_Authorize_SISCall
    res = timeGroup(groups[3].split('::')[1], () => http.get(res.headers.Location), {
      isStatusCode200,
      ...pageContentCheck('Confirm your details')
    })
  })

  //B03_SISIDReuse_03_ConfirmDetails
  timeGroup(groups[4], () => {
    // 01_ConfirmDetails_Continue_SISCall
    res = timeGroup(
      groups[5].split('::')[1],
      () =>
        res.submitForm({
          fields: { action: 'Continue' },
          params: { redirects: 1 }
        }),
      {
        isStatusCode302,
        ...redirectLocationValidation(`${env.orchStubEndPoint}/?code`)
      }
    )

    // 02_OrchStub
    res = timeGroup(groups[6].split('::')[1], () => http.get(res.headers.Location), {
      isStatusCode200,
      ...pageContentCheck('Retrieved user identity')
    })
  })

  iterationsCompleted.add(1)
}

export async function useridentity(): Promise<void> {
  const groups = groupMap.useridentity
  const subjectID = 'urn:fdc:gov.uk:2022:' + uuidv4()
  let res: Response

  iterationsStarted.add(1)
  const persistVCHeaders = {
    headers: {
      'x-api-key': env.evcsStubApiKey
    }
  }
  const persistVCJWTTokens = {
    fraud:
      'eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1cm46ZmRjOmdvdi51azoyMDIyOkNZN1E2TDd4MEFlQWNmYUdlazY2R2FKeVhhM2R4RVhBaDRxWWtETUVzMUUiLCJuYmYiOjE3NjAyOTk1ODcsImlzcyI6Imh0dHBzOi8vcmV2aWV3LWYuZGV2LmFjY291bnQuZ292LnVrIiwidm90IjoiUDIiLCJleHAiOjE3Nzg2MTYzODcsImlhdCI6MTc2MDI5OTU4NywidmMiOnsiZXZpZGVuY2UiOlt7ImFjdGl2aXR5SGlzdG9yeVNjb3JlIjowLCJ2YWxpZGl0eVNjb3JlIjowLCJ2ZXJpZmljYXRpb25TY29yZSI6MCwic3RyZW5ndGhTY29yZSI6MCwidHhuIjoidHhuIiwiaWRlbnRpdHlGcmF1ZFNjb3JlIjoyLCJ0eXBlIjoiSWRlbnRpdHlDaGVjayIsImNoZWNrRGV0YWlscyI6W3siY2hlY2tNZXRob2QiOiJkYXRhIiwiZnJhdWRDaGVjayI6Im1vcnRhbGl0eV9jaGVjayJ9LHsiY2hlY2tNZXRob2QiOiJkYXRhIiwiZnJhdWRDaGVjayI6ImlkZW50aXR5X3RoZWZ0X2NoZWNrIn0seyJjaGVja01ldGhvZCI6ImRhdGEiLCJmcmF1ZENoZWNrIjoic3ludGhldGljX2lkZW50aXR5X2NoZWNrIn0seyJjaGVja01ldGhvZCI6ImRhdGEiLCJmcmF1ZENoZWNrIjoiaW1wZXJzb25hdGlvbl9yaXNrX2NoZWNrIn1dLCJjaSI6WyJGMDQiXX1dLCJjcmVkZW50aWFsU3ViamVjdCI6eyJuYW1lIjpbeyJuYW1lUGFydHMiOlt7InR5cGUiOiJHaXZlbk5hbWUiLCJ2YWx1ZSI6IkphbmUifSx7InR5cGUiOiJGYW1pbHlOYW1lIiwidmFsdWUiOiJXcmlnaHQifV0sInZhbGlkRnJvbSI6IjIwMTktMDQtMDEifSx7InZhbGlkVW50aWwiOiIyMDI5LTA0LTAxIiwibmFtZVBhcnRzIjpbeyJ0eXBlIjoiR2l2ZW5OYW1lIiwidmFsdWUiOiJKYW5lIn0seyJ0eXBlIjoiRmFtaWx5TmFtZSIsInZhbHVlIjoiV3JpZ2h0In1dfV0sImJpcnRoRGF0ZSI6W3sidmFsdWUiOiIxOTg5LTA3LTA2In1dfSwidHlwZSI6WyJWZXJpZmlhYmxlQ3JlZGVudGlhbCIsIklkZW50aXR5Q2hlY2tDcmVkZW50aWFsIl0sIkBjb250ZXh0IjpbImh0dHBzOi8vd3d3LnczLm9yZy8yMDE4L2NyZWRlbnRpYWxzL3YxIiwiaHR0cHM6Ly92b2NhYi5sb25kb24uY2xvdWRhcHBzLmRpZ2l0YWwvY29udGV4dHMvaWRlbnRpdHktdjEuanNvbmxkIl19LCJ2dG0iOiJodHRwczovL29pZGMuYWNjb3VudC5nb3YudWsvdHJ1c3RtYXJrIn0.xUPW2AvpVTBzeFrJSwrJz47N4RA3Eveyr-uWgCYfxSoNmpSPvuQQgenfS7lxBzs4esP8NSch999SrS6IFTkl-g', // pragma: allowlist secret
    passport:
      'eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1cm46ZmRjOmdvdi51azoyMDIyOjU3YTI0Yzc5LWJmNWEtNDNiZC1iMWRmLWRhMDRhODhiYTZmZSIsIm5iZiI6MTc2MDI5OTU4NywiaXNzIjoiaHR0cHM6Ly9yZXZpZXctcC5hY2NvdW50Lmdvdi51ayIsInZvdCI6IlAyIiwiZXhwIjoxNzc4NjE2Mzg3LCJpYXQiOjE3NjAyOTk1ODcsInZjIjp7ImV2aWRlbmNlIjpbeyJhY3Rpdml0eUhpc3RvcnlTY29yZSI6MCwidmFsaWRpdHlTY29yZSI6MCwidmVyaWZpY2F0aW9uU2NvcmUiOjAsInN0cmVuZ3RoU2NvcmUiOjQsInR4biI6InR4biIsImlkZW50aXR5RnJhdWRTY29yZSI6MCwidHlwZSI6IklkZW50aXR5Q2hlY2siLCJjaGVja0RldGFpbHMiOlt7ImNoZWNrTWV0aG9kIjoiZGF0YSIsImRhdGFDaGVjayI6InJlY29yZF9jaGVjayJ9XSwiZmFpbGVkQ2hlY2tEZXRhaWxzIjpbeyJjaGVja01ldGhvZCI6ImRhdGEiLCJkYXRhQ2hlY2siOiJjYW5jZWxsZWRfY2hlY2sifSx7ImNoZWNrTWV0aG9kIjoiZGF0YSIsImRhdGFDaGVjayI6Imxvc3Rfc3RvbGVuX2NoZWNrIn1dfV0sImNyZWRlbnRpYWxTdWJqZWN0Ijp7Im5hbWUiOlt7Im5hbWVQYXJ0cyI6W3sidHlwZSI6IkdpdmVuTmFtZSIsInZhbHVlIjoiSmFuZSJ9LHsidHlwZSI6IkZhbWlseU5hbWUiLCJ2YWx1ZSI6IldyaWdodCJ9XSwidmFsaWRGcm9tIjoiMjAxOS0wNC0wMSJ9LHsidmFsaWRVbnRpbCI6IjIwMjktMDQtMDEiLCJuYW1lUGFydHMiOlt7InR5cGUiOiJHaXZlbk5hbWUiLCJ2YWx1ZSI6IkphbmUifSx7InR5cGUiOiJGYW1pbHlOYW1lIiwidmFsdWUiOiJXcmlnaHQifV19XSwiYmlydGhEYXRlIjpbeyJ2YWx1ZSI6IjE5ODktMDctMDYifV0sInBhc3Nwb3J0IjpbeyJkb2N1bWVudE51bWJlciI6IjEyMjM0NTY3OCIsImV4cGlyeURhdGUiOiIyMDIyLTAyLTAyIiwiaWNhb0lzc3VlckNvZGUiOiJHQlIifV19LCJ0eXBlIjpbIlZlcmlmaWFibGVDcmVkZW50aWFsIiwiSWRlbnRpdHlDaGVja0NyZWRlbnRpYWwiXSwiQGNvbnRleHQiOlsiaHR0cHM6Ly93d3cudzMub3JnLzIwMTgvY3JlZGVudGlhbHMvdjEiLCJodHRwczovL3ZvY2FiLmxvbmRvbi5jbG91ZGFwcHMuZGlnaXRhbC9jb250ZXh0cy9pZGVudGl0eS12MS5qc29ubGQiXX0sInZ0bSI6Imh0dHBzOi8vb2lkYy5hY2NvdW50Lmdvdi51ay90cnVzdG1hcmsifQ.ZcXdVTWbkurRCl854IkYWCZHqAAn2y5WVhoqXs1p-n8pbEyS3xWFCog-_cVtBVrYQdkxtIQJN4jr6265bbTohA', // pragma: allowlist secret
    kbv: 'eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1cm46ZmRjOmdvdi51azoyMDIyOlBWUUk3Z0VmR1o2a080X0Z4eDZjaHF0SGNobzVzcjgtazA0MUdxci1YbzQiLCJuYmYiOjE3NjAyOTk1ODcsImlzcyI6Imh0dHBzOi8vcmV2aWV3LWsuYWNjb3VudC5nb3YudWsiLCJ2b3QiOiJQMiIsImV4cCI6MTc3ODYxNjM4NywiaWF0IjoxNzYwMjk5NTg3LCJ2YyI6eyJldmlkZW5jZSI6W3siYWN0aXZpdHlIaXN0b3J5U2NvcmUiOjAsInZhbGlkaXR5U2NvcmUiOjAsInZlcmlmaWNhdGlvblNjb3JlIjoyLCJzdHJlbmd0aFNjb3JlIjowLCJ0eG4iOiJ0eG4iLCJpZGVudGl0eUZyYXVkU2NvcmUiOjAsInR5cGUiOiJJZGVudGl0eUNoZWNrIn1dLCJjcmVkZW50aWFsU3ViamVjdCI6eyJuYW1lIjpbeyJuYW1lUGFydHMiOlt7InR5cGUiOiJHaXZlbk5hbWUiLCJ2YWx1ZSI6IkphbmUifSx7InR5cGUiOiJGYW1pbHlOYW1lIiwidmFsdWUiOiJXcmlnaHQifV0sInZhbGlkRnJvbSI6IjIwMTktMDQtMDEifSx7InZhbGlkVW50aWwiOiIyMDI5LTA0LTAxIiwibmFtZVBhcnRzIjpbeyJ0eXBlIjoiR2l2ZW5OYW1lIiwidmFsdWUiOiJKYW5lIn0seyJ0eXBlIjoiRmFtaWx5TmFtZSIsInZhbHVlIjoiV3JpZ2h0In1dfV0sImJpcnRoRGF0ZSI6W3sidmFsdWUiOiIxOTg5LTA3LTA2In1dfSwidHlwZSI6WyJWZXJpZmlhYmxlQ3JlZGVudGlhbCIsIklkZW50aXR5Q2hlY2tDcmVkZW50aWFsIl0sIkBjb250ZXh0IjpbImh0dHBzOi8vd3d3LnczLm9yZy8yMDE4L2NyZWRlbnRpYWxzL3YxIiwiaHR0cHM6Ly92b2NhYi5sb25kb24uY2xvdWRhcHBzLmRpZ2l0YWwvY29udGV4dHMvaWRlbnRpdHktdjEuanNvbmxkIl19LCJ2dG0iOiJodHRwczovL29pZGMuYWNjb3VudC5nb3YudWsvdHJ1c3RtYXJrIn0.g610xpaS5QmLBWihiC9yc9iNcLIlm7U3BGvcqZGwj4PiLA1r5trOdSBZnJbk845INCAUXhMgn4TiIKmRk3g1cA' // pragma: allowlist secret
  }
  const persistVCReqBody = JSON.stringify(
    Object.values(persistVCJWTTokens).map(token => generateCreateVCPayload(token, 'CURRENT'))
  )

  // B03_SIS_01_PersistVCStubCall
  timeGroup(groups[0], () => http.post(env.evcsStubUrl + `/vcs/${subjectID}`, persistVCReqBody, persistVCHeaders), {
    isStatusCode202: r => r.status === 202,
    ...pageContentCheck('messageId')
  })

  sleepBetween(1, 3)

  // B03_SIS_02_GetMockTokenForIdentity
  res = timeGroup(
    groups[1],
    () =>
      http.post(
        env.mockTokenUrl + '/generate',
        JSON.stringify({
          sub: subjectID,
          scope: null,
          ttl: 120
        })
      ),
    { isStatusCode200, ...pageContentCheck('token') }
  )

  sleepBetween(1, 3)

  const identityMockToken = getToken(res)

  //Signing Stored Identity(SIS) payload record
  const payloads = {
    identityPayload: generateIdentityPayload(subjectID)
  }
  const createJwt = async (key: JsonWebKey, payload: object): Promise<string> => {
    const escdaParam: EcKeyImportParams = { name: 'ECDSA', namedCurve: 'P-256' }
    const importedKey = await crypto.subtle.importKey('jwk', key, escdaParam, true, ['sign'])
    return signJwt('ES256', importedKey, payload, env.userIdentityKid)
  }
  const identityJWT = await createJwt(keys.useridentity, payloads.identityPayload)
  const identityReqBody = JSON.stringify({
    userId: subjectID,
    si: {
      jwt: identityJWT,
      vot: 'P2'
    }
  })
  const identityHeaders = {
    headers: {
      Authorization: `Bearer ${identityMockToken}`,
      'x-api-key': env.evcsStubApiKey
    }
  }

  //B03_SIS_03_IdentityStubCall
  timeGroup(groups[2], () => http.post(env.evcsStubUrl + '/identity', identityReqBody, identityHeaders), {
    isStatusCode202
  })

  sleepBetween(1, 3)

  // B03_SIS_04_GetMockTokenForUserIdentity
  res = timeGroup(
    groups[3],
    () =>
      http.post(
        env.mockTokenUrl + '/generate',
        JSON.stringify({
          sub: subjectID,
          scope: null,
          ttl: 120
        })
      ),
    { isStatusCode200, ...pageContentCheck('token') }
  )

  sleepBetween(1, 3)

  const userIdentityToken = getToken(res)

  const userIdentityHeaders = {
    headers: {
      Authorization: `Bearer ${userIdentityToken}`,
      'x-api-key': env.userIdentityApiKey
    }
  }
  const useridentityReqBody = JSON.stringify({
    vtr: ['P2'],
    govukSigninJourneyId: uuidv4()
  })

  // B03_SIS_05_UserIdentityCall
  timeGroup(
    groups[4],
    () => http.post(env.userIdentityUrl + '/user-identity', useridentityReqBody, userIdentityHeaders),
    {
      isStatusCode200,
      ...pageContentCheck('DECERQUEIRA')
    }
  )

  iterationsCompleted.add(1)
}

function getToken(r: Response): string {
  const token = r.json('token')
  if (token !== null && typeof token === 'string') return token
  fail('token not found')
}

type VcState = 'CURRENT' | 'PENDING'
interface CreateVCPayload {
  vc: string
  state: VcState
  provenance: string
}

function generateCreateVCPayload(vcJWT: string, vcState: VcState): CreateVCPayload {
  return {
    vc: vcJWT,
    state: vcState,
    provenance: 'ONLINE'
  }
}
